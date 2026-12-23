# The map as land

The new look of the map, opened with `?look=land`. It grows beside the old map until it can take its place. This page says what the picture means and how that is checked. The code is in [`packages/viewer/src/land/`](../../packages/viewer/src/land/).

## What the ground means

Every island is a folder, every field is a file, every furrow is a line of code. The ground of a line follows from the commit that last changed it (its origin commit):

| Ground | Rule for the line | Words in the legend |
|---|---|---|
| Fog | The commit is agent-attributed | From a commit marked by an AI agent |
| Clear | Otherwise, the commit has no mark or a bot's, and is older than the preview of GitHub Copilot (2021-06-29) | Last changed before GitHub Copilot came out |
| Haze | Everything else, including lines from behind the edge of a shallow clone and commits whose date git can't read | Changed since then, no agent mark. Nobody can tell |
| Sun | A passed exercise covers the line. Not drawn yet | You passed an exercise on it |

The map never says that a person wrote something, because git doesn't know that. The rule is one function, `groundOf` in `ground.ts`. [Why these four, and why that date](../adr/0011-four-kinds-of-ground.md)

The sentence at the top puts the picture into words. Its number is worked out from the lines of the drawn files. Fog leads the sentence from 20% on, otherwise the largest ground does.

The map draws text files without generated and vendored ones, like the old map.

## Data

`land.json` holds the day and class of the origin commit of every line, and its width. It holds no time of day, because a published map should not show at what hour somebody worked. Commits of the same day and class share one entry, so the border between two commits is not in there. The manifest announces it with `options.land`. [Its format and its limits](land.md) belong to the engine. `data.ts` refuses a file that can't be right. Without it, the counts per file from `surviving.json` decide: agent-attributed lines are fog and the rest is haze, because there are no dates. The furrows are even then. If the manifest announces the file and it can't be read, the words at the top and the info dialog say so. If nothing is known about the lines, because the history was left out or `kenmap open` was stopped too early, the legend calls the green ground bare and not clear.

The land is drawn from `files.json` alone, so it is there first. When the facts about the lines arrive, the fog rolls in and nothing moves.

## Decisions

- **Area.** A field's area grows with its number of lines. A file shorter than 12 lines gets the area of 12, or nobody could see it. A very long file gets at most a tenth of all the others together. In a repository of fewer than 61 files that limit is looser. The details of such a file and the info dialog say so.
- **Neighbours.** In a folder, files with little or no fog lie next to each other, so that they form one large clearing instead of many small holes. The order comes from `added_agent` in `files.json`, which is there from the start, so nothing moves later. It only chooses the place: the fog itself comes from the facts per line. A clearing gets fewer groups, or is left out, where its fields would become thin strips.
- **Haze.** Thin blue mist with the green ground showing through. Haze may cross borders, fog may not: its banks lie over several fields and the hedges between them, or every hazy field would look like a grey tile. So it does not show the exact share of a field, only more haze where more lines are hazy. A field without hazy lines gets at most 10% on average, from the mist of its neighbours. The line at the top gives the exact numbers of a folder or file on the way down.
- **Groups.** A folder that holds a large part of the repository becomes several islands. Its name sits on a thin line over all of them.
- **Fog.** Clouds follow the real share of every field. A field with no agent-attributed line has none, not even from its neighbours. That holds from 14 px on. A smaller field can catch some fog from them, and more of it at a lower quality, because the hidden picture that says where fog lies is coarser than the field. The fog is a true volume that the graphics card walks through step by step, because flat pictures of clouds look like stains when the camera tilts. From above and at the best quality, the fog over a field of at least 14 px is at most 20 points off its share, and a field without such lines gets none. A small field has room for only two or three clouds, so where they lie would be luck: instead one bank of fog lies over one side of it and covers its share. `cover.mjs` fails if a field is further off. On the way down the clouds open anyway, and there each field moves towards the share of its neighbourhood and the hedges between foggy fields close, or the clouds would break along the borders like a brick wall. A field of at least 14 px with no agent-attributed line has no fog at any height.
- **Names.** Names never touch each other, and larger ones choose their places first. A file name that is wider than its field is cut at the end and gets "…". Whole names go first, and next to a shortened name the neighbouring fields stay without one, so that the map stays calm. From above, only the files around the pointer have names. Once nothing moves, no name appears, changes or vanishes by itself: the lamp at the pointer goes out after a while, but the names stay until the camera or the pointer moves or the pointer leaves the map.
- **Names in motion.** While the map moves, names are as calm as on a printed map that comes closer. Who is there stays, for as long as the name fits and no name that weighs twice as much needs the place. It never jumps to another place of its field: if its place no longer fits, it fades out there, and the other place waits like a new name. A new name waits until its place has been free for a fifth of a second, and it only comes if at its present speed it will still be in the window, and fit into its field, 0.8 seconds later. On the last stretch of the way up no new names come, because the small ones would have to leave at once and the title needs its place. While the map moves, the pointer names only the file right under it. No name is cut while the map moves: one that has no room any more fades out, and is cut once when the map stands still. A shortened name keeps its text until the whole name has room, and then the old text fades into the new one. So the same view may show other names, depending on the way there. With reduced motion there is no way there, and names change at once.
- **Way down.** From above the camera is tilted and the land gently bent. Both fade on the way down, while evening falls: the ground gets dark and calm, and the lines glow. The gaps between fields stop growing, but the ground of a file ends soon after its last line at every height: a side moves out by at most 15% of the field's shorter side, and what is left up to the shore is woodland. The view is flat before a line is 8 px high. The way ends there. Readable text comes in a later step.
- **Rest.** The wind dies down a few seconds after the last touch. A map at rest, in a hidden tab, or with reduced motion draws nothing.
- **Slow computers.** Four levels of quality differ in sharpness. A lower one also makes the fog coarser: fields under 14 px catch more of it from their neighbours, and in larger ones it can be a little more than 20 points off its share. The map chooses by its measured frame times and starts at the lowest without a graphics card. Without WebGL2, or if a shader fails, it shows a still picture with the same names, colours and words. If anything else fails, the page says in a sentence that the map could not be drawn.
- **Fonts.** Newsreader and Inter come with the viewer, because the fonts of the design exist only on Macs. Both are under the SIL Open Font License ([`FONT-LICENSES.txt`](../../FONT-LICENSES.txt)).

## The modules

| Module | What it does |
|---|---|
| `data.ts`, `useGroundFacts.ts` | Fetch and check the facts about the lines |
| `ground.ts`, `words.ts` | The rule above, the counts, and the sentences |
| `parcels.ts`, `layout.ts` | Folders become islands, files become fields with columns of lines |
| `camera.ts`, `mover.ts`, `controls.ts` | Where the camera is, how it flies, and what hands and keys do |
| `furrows.ts`, `noise.ts` | Tables for the graphics card: the lines, and the clouds |
| `scene.ts`, `gl.ts`, `shaders/` | The drawing: water, fields, fog |
| `names.ts`, `namePainter.ts` | Which names are shown and where, and their letters |
| `engine.ts`, `quality.ts`, `still.ts` | When to draw, how sharp, and what to do without WebGL2 |
| `Land.tsx`, `Legend.tsx`, `LandInfo.tsx` | The words around the map |
| `Trouble.tsx` | What the page says if the map fails |

## Checks

- Unit tests lie beside the modules: `pnpm --filter @kenmap/viewer run test`.
- `node packages/viewer/test/land/browser.mjs` runs on the built viewer. Names, both window sizes, the way down and the still picture are checked in Chromium, Firefox and WebKit. Late fog, rest, a hidden tab, reduced motion, names in motion, failures and a lost WebGL context are checked in Chromium.
- `node bench/land/cover.mjs` compares the fog with the facts, and `node bench/land/speed.mjs` measures speed. [What they print](../../bench/README.md#the-new-map)
