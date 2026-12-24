import { Component, type ReactNode } from "react";

/**
 * Stands around the new map. If its code doesn't load, or something in it fails, React would remove
 * the whole page. This shows `instead` in its place. React offers this only to classes.
 */
export class Trouble extends Component<{ instead: ReactNode; children: ReactNode }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    return this.state.failed ? this.props.instead : this.props.children;
  }
}
