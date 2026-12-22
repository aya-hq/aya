# Pictures and films on aya.codes

Recorded in the built app in Conversation mode, in a throwaway repo with a scripted agent. To retake them (needs
ImageMagick and ffmpeg, about three minutes):

```sh
npm run build
npx playwright test -c scripts/site   # writes raw/ (ignored by git)
sh scripts/site/pictures.sh           # makes the WebP, MP4 and chart.html files here
```

The scenes are in `scripts/site/shots.spec.ts`, what the agent says and does in `scripts/site/agent.cjs`. They play
several times slower than the films, so there are enough frames. The spec shows the temporary folder's path as `~/code`
and draws the mouse pointer. Each film ends on the picture of the same name, which replaces it on the page.

`chart.html` is the artifact the agent makes in the film (`scripts/site/latency.html`), live on the page.
