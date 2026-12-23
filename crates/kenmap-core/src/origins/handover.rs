//! Pass items from several workers to one reader that needs them in order,
//! and keep what waits in between under a fixed limit.
//!
//! The workers are faster than the reader can use their items, because each
//! of them is at another place in the order. Without a limit, everything
//! would pile up in memory. So a worker asks for room before it stores
//! something, and waits when there is none.
//!
//! One item never waits for room: the one the reader needs next. It does not
//! count towards the limit either, because the reader would hold it anyway.
//! That is why this cannot lock up. Items are given to the workers in order,
//! so some worker has the next one or is free to take it, and that worker
//! can always go on.

use std::collections::HashMap;
use std::sync::{Condvar, Mutex, MutexGuard};
use std::thread;

/// Workers ask for this much room at a time, so that they do not take the
/// lock for each small thing they store.
const STEP: usize = 4 * 1024;

pub(super) struct Handover<T, E> {
    limit: usize,
    state: Mutex<State<T, E>>,
    /// Tells the reader that an item has arrived.
    arrived: Condvar,
    /// Tells the workers that there may be room now.
    room: Condvar,
}

struct State<T, E> {
    /// The number of the item that the reader needs next.
    next: usize,
    /// Items that wait for their turn, with the room each one takes.
    ready: HashMap<usize, (Result<T, E>, usize)>,
    /// The room taken by waiting items and by items that are being read.
    held: usize,
    /// The largest value `held` ever had.
    most_held: usize,
    stopped: bool,
}

/// The work ended early, because of an error somewhere else.
pub(super) struct Stopped;

impl<T, E> Handover<T, E> {
    pub(super) fn new(limit: usize) -> Self {
        Self {
            limit,
            state: Mutex::new(State {
                next: 0,
                ready: HashMap::new(),
                held: 0,
                most_held: 0,
                stopped: false,
            }),
            arrived: Condvar::new(),
            room: Condvar::new(),
        }
    }

    fn lock(&self) -> MutexGuard<'_, State<T, E>> {
        self.state.lock().expect("no thread panics with the lock")
    }

    /// Room for item number `index`, which its worker is about to read.
    pub(super) fn room_for(&self, index: usize) -> Room<'_, T, E> {
        Room {
            handover: self,
            index,
            taken: 0,
            unused: 0,
        }
    }

    /// Waits for the next item. `None` when the work was stopped.
    pub(super) fn take(&self) -> Option<Result<T, E>> {
        let mut state = self.lock();
        loop {
            if state.stopped {
                return None;
            }
            let next = state.next;
            if let Some((item, room)) = state.ready.remove(&next) {
                state.next += 1;
                state.held -= room;
                self.room.notify_all();
                return Some(item);
            }
            state = self.arrived.wait(state).expect("no thread panics with it");
        }
    }

    /// Stops the workers and the reader, also those that are waiting.
    fn stop(&self) {
        // A thread that panics calls this too, so it must not panic again.
        if let Ok(mut state) = self.state.lock() {
            state.stopped = true;
        }
        self.arrived.notify_all();
        self.room.notify_all();
    }

    /// Stops everything when the reader is done, also when it ends early.
    pub(super) fn stop_at_end(&self) -> StopAtEnd<'_, T, E> {
        StopAtEnd {
            handover: self,
            only_after_a_panic: false,
        }
    }

    /// Stops everything when a worker panics. The reader would otherwise
    /// wait forever for the item of that worker.
    pub(super) fn stop_after_panic(&self) -> StopAtEnd<'_, T, E> {
        StopAtEnd {
            handover: self,
            only_after_a_panic: true,
        }
    }

    pub(super) fn most_held(&self) -> usize {
        self.lock().most_held
    }
}

/// The room that one item takes while it is read and while it waits.
pub(super) struct Room<'a, T, E> {
    handover: &'a Handover<T, E>,
    index: usize,
    taken: usize,
    unused: usize,
}

impl<T, E> Room<'_, T, E> {
    /// Call this before storing `size` more bytes. It waits until they fit,
    /// or until the reader needs this item.
    pub(super) fn add(&mut self, size: usize) -> Result<(), Stopped> {
        if size > self.unused {
            let more = (size - self.unused).max(STEP);
            let handover = self.handover;
            let mut state = handover.lock();
            loop {
                if state.stopped {
                    return Err(Stopped);
                }
                if state.next == self.index {
                    // From now on this item needs no room.
                    self.unused = usize::MAX;
                    return Ok(());
                }
                if state.held + more <= handover.limit {
                    break;
                }
                state = handover.room.wait(state).expect("no thread panics with it");
            }
            state.held += more;
            state.most_held = state.most_held.max(state.held);
            self.taken += more;
            self.unused += more;
        }
        if self.unused != usize::MAX {
            self.unused -= size;
        }
        Ok(())
    }

    /// Hands the finished item over, and gives back the room it did not use.
    pub(super) fn hand_over(self, item: Result<T, E>) {
        let mut state = self.handover.lock();
        let mut room = self.taken;
        if self.unused != usize::MAX {
            room -= self.unused;
            state.held -= self.unused;
            self.handover.room.notify_all();
        }
        state.ready.insert(self.index, (item, room));
        self.handover.arrived.notify_one();
    }
}

pub(super) struct StopAtEnd<'a, T, E> {
    handover: &'a Handover<T, E>,
    only_after_a_panic: bool,
}

impl<T, E> Drop for StopAtEnd<'_, T, E> {
    fn drop(&mut self) {
        if !self.only_after_a_panic || thread::panicking() {
            self.handover.stop();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::time::Duration;

    #[test]
    fn items_arrive_in_order_and_what_waits_stays_under_the_limit() {
        const ITEMS: usize = 400;
        for workers in [1, 2, 8] {
            let handover = Handover::<usize, ()>::new(10 * STEP);
            let numbers = AtomicUsize::new(0);
            thread::scope(|scope| {
                let _stop = handover.stop_at_end();
                for _ in 0..workers {
                    scope.spawn(|| {
                        loop {
                            let index = numbers.fetch_add(1, Ordering::Relaxed);
                            if index >= ITEMS {
                                break;
                            }
                            let mut room = handover.room_for(index);
                            // Every 50th item alone is larger than the limit.
                            let parts = if index % 50 == 7 { 100 } else { index % 5 };
                            for _ in 0..parts {
                                if room.add(STEP / 2).is_err() {
                                    return;
                                }
                            }
                            room.hand_over(Ok(index));
                        }
                    });
                }
                // The workers get ahead, so there is something to limit.
                while handover.most_held() <= 5 * STEP {
                    thread::sleep(Duration::from_millis(1));
                }
                for expected in 0..ITEMS {
                    assert_eq!(handover.take(), Some(Ok(expected)));
                }
            });
            assert!(handover.most_held() <= 10 * STEP);
            assert_eq!(handover.lock().held, 0);
        }
    }

    #[test]
    fn a_reader_that_ends_frees_the_workers_that_wait() {
        let handover = Handover::<(), ()>::new(STEP);
        thread::scope(|scope| {
            let worker = scope.spawn(|| {
                // Item 0 never comes, so item 1 can only end by being stopped.
                let mut room = handover.room_for(1);
                while room.add(STEP).is_ok() {}
            });
            drop(handover.stop_at_end());
            worker.join().unwrap();
        });
    }

    #[test]
    fn a_worker_that_panics_frees_the_reader() {
        let handover = Handover::<(), ()>::new(STEP);
        thread::scope(|scope| {
            let worker = scope.spawn(|| {
                let _stop = handover.stop_after_panic();
                panic!("this panic belongs to the test");
            });
            assert_eq!(handover.take(), None);
            assert!(worker.join().is_err());
        });
    }
}
