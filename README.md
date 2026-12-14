# Huss Cam

A webcam effects app for calls. It watches you through your webcam and reacts to two moves:

- **HUSS:** karate chop across your body, arm starting straight out to the side and chopping up and across. Every chop flashes **HUSS** and plays "huss". Alternate arms for "huss huss huss".
- **Cheese smash:** raise a fist above your shoulder to start **3, 2, 1**. Pull it back behind your head, throw it forward on 1 for **CHEESE!**, then slam it at the camera and the screen shatters.

Everything runs in your browser on your own machine. Nothing is uploaded.

## Run it

You need [Node.js](https://nodejs.org) (the LTS installer is fine). Then in this folder:

```
npm start
```

Open http://localhost:8080 in **Chrome or Edge** and press **Start camera**.

Press **S** (or the ⚙ button) for settings: camera, sound output, custom sounds, tracking overlay and sensitivity. Press **H**, **C** or **X** to test HUSS, CHEESE and the smash without doing the moves.

## Use it in Discord, Zoom, Teams and so on (Windows)

### Video: OBS Virtual Camera

1. Install [OBS Studio](https://obsproject.com).
2. Add a **Window Capture** source and pick the Huss Cam browser window. Crop out the browser bars (hold Alt and drag the edges), or press F11 in the browser for full screen.
3. Click **Start Virtual Camera**.
4. In your call app, choose **OBS Virtual Camera** as your camera.

Close other apps using your real webcam first, because Windows lets only one app use it at a time.

### Audio: VB-Cable

1. Install [VB-Cable](https://vb-audio.com/Cable/) and restart.
2. In Huss Cam settings, set **Sound output** to **CABLE Input (VB-Audio Virtual Cable)**. Keep **Also play on my speakers** ticked to hear it yourself.
3. Your call app now needs your voice *and* the cable. The simplest way: in Windows Sound settings, open **Recording → your real microphone → Properties → Listen**, tick **Listen to this device** and play it through **CABLE Input**. Then pick **CABLE Output** as the microphone in your call app.

Turn off noise suppression in your call app (Discord's Krisp, for example) or it may filter out the sound effects.

## Tuning

Turn on **Show tracking** in settings to see what the camera tracks. If chops don't register, stand far enough back that your shoulders and both arms are in frame, and lower **Chop reach out to the side**. If the smash doesn't fire, lower **Slam: fist size growth**. The screen also shatters on its own shortly after CHEESE if the slam is missed.

## Development

`npm test` runs the gesture tests. The gesture logic lives in `src/gestures.js` and has no browser dependencies, so it can be tested with recorded or made-up landmark data.
