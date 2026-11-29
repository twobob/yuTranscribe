# YuTranscribe

Live English captions for speech in another language, in Firefox. Play a video or a live stream in Russian, German, Spanish, Italian or Portuguese and YuTranscribe shows English subtitles on the page.

Everything runs on your own machine with Whisper and WebGPU. Audio and captions never leave your computer (see [PRIVACY.md](PRIVACY.md)).

![The control panel with the language list open](docs/panel-language-menu.png)

## What it does

- Captions any unmuted audio or video on a page, including live streams.
- Tells speech from background music and game sound, and stays quiet when nobody is talking.
- Waits for the end of a phrase, so captions are whole sentences rather than fragments.
- Lets you pick the spoken language and the model size from a small panel on the page.
- Watches itself: if the engine stalls or the player swaps its video, it recovers without a page reload.

## Requirements

- **Firefox 142 or later.**
- **WebGPU.** It is on by default in current Firefox for Windows. Without it the extension falls back to the CPU, which is too slow to follow live speech.
- **A one-time model download** from huggingface.co the first time captions are needed: about 290 MB for the default model. It is cached afterwards.

To turn WebGPU on by hand:

1. Open `about:config`.
2. Set `dom.webgpu.enabled` to `true`.
3. On Windows, set `gfx.webgpu.force-enabled` to `true` if needed.
4. Restart Firefox.

## Installation

YuTranscribe is not signed by Mozilla yet, so the release version of Firefox will not install it permanently. Download the `.xpi` from the [releases page](https://github.com/twobob/yuTranscribe/releases), then use one of the two routes below.

### Firefox Developer Edition or Nightly (stays installed)

1. Open `about:config` and set `xpinstall.signatures.required` to `false`.
2. Open `about:addons`, click the gear icon and choose **Install Add-on From File...**.
3. Select the `.xpi` file.

### Any Firefox 142 or later (until restart)

1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on...** and select the `.xpi` file.

A temporary add-on is removed when Firefox restarts.

### Building it yourself

```bash
npm ci
npm run package
```

This writes `web-ext-artifacts/yutranscribe-webgpu-<version>.xpi`. Getting a build signed is covered in [RELEASING.md](RELEASING.md).

## Using it

Play something. Once a page is playing unmuted media, a small panel appears at the top right and captions appear at the bottom of the page.

### The panel

| Control | What it does |
| --- | --- |
| Language badge (`RU`, `DE`, ...) | Click to open the language list and pick the language being spoken. |
| Status | What the engine is doing right now (see below). |
| **Disable** / **Enable** | Turns captions off and on everywhere. |
| `RU+EN` | Dual subtitles: shows the original language above the English. Roughly doubles the work. |
| `A-` / `A+` | Caption text size. |
| `tiny` / `base` / `small` | Model size. Click to switch. |
| Minimise, close | Shrink the panel to the badge and the on/off button, or remove it from the page. |

Drag the panel by any part that is not a button. The captions can be dragged too.

The toolbar popup has the same settings, plus caption style, a line showing whether your machine is keeping up, and a button to bring the panel back after closing it.

### Status messages

| Status | Meaning |
| --- | --- |
| Listening (Ready) | Waiting for speech. |
| Voice detected... | Someone is speaking; the phrase is being collected. |
| Translating... | The phrase is with the model. |
| Loading model... | The model is being downloaded or loaded. Captions start when it finishes. |
| Restarting engine... | The engine stalled and is restarting itself. |
| Captions stalled. Try a smaller model. | It restarted three times in ten minutes and gave up. |

### Captions

- A caption appears a second or two after the speaker finishes a phrase.
- It stays up until the next caption replaces it, for 10 seconds at most.
- Well-known phrases that Whisper invents ("Thank you.", "Thanks for watching", subtitle credits) are hidden when they are the whole caption. The same words inside a sentence are shown.

### Studio

**Open Live Audio Studio** in the popup opens a page for testing with your microphone or a local audio or video file. It keeps a transcript you can copy or download as `.srt`.

## Languages

Captions are always in English, because that is the only language Whisper translates into.

| Spoken language | Tested here on live streams |
| --- | --- |
| Russian (default) | yes |
| German | yes |
| Spanish | no |
| Italian | no |
| Portuguese | no |

The list is deliberately short. These are the languages the small Whisper models translate well, going by the per-language results in the Whisper paper. Languages that only do well on the large model, such as Polish, Ukrainian and Turkish, are left out.

## Model sizes

| Model | Download | Load | Notes |
| --- | --- | --- | --- |
| Tiny | about 150 MB | 0.55x | Fastest, least accurate. For slower machines. |
| Base (default) | about 290 MB | 0.78x | Balanced. |
| Small | about 510 MB | 1.93x | Clearly more accurate, especially on names and jargon. Needs a fast machine. |

Load is model time divided by speech time: below 1x keeps up, above 1x falls behind and phrases get skipped. The figures are from one machine on the same two minutes of real commentary with dual subtitles on; with dual subtitles off the load is roughly half.

Any machine may try any size. The panel helps you choose: when captions fall behind, the model chip turns amber and offers the faster size; when there is plenty to spare, it turns green and offers the larger one.

## Limitations

- Captions trail the speech by a few seconds, because they wait for the phrase to end.
- Clear speech translates well. Fast, slangy or mumbled speech over loud game sound comes out rough, less so with the Small model.
- Muted media is not captioned.
- Media served from another site without CORS headers cannot be captioned: the browser does not let extensions read that audio.
- DRM-protected streams cannot be captured.
- When a `<video>` element itself is fullscreen, rather than the player around it, the browser shows nothing but the video, so captions are hidden.

## Privacy

No audio, captions or browsing information is sent anywhere. The only network request is the model download from huggingface.co. Details are in [PRIVACY.md](PRIVACY.md).

## Development

```bash
npm test                          # unit tests
npm run lint                      # Mozilla add-on linter
npm run test:firefox              # end-to-end checks in headless Firefox
npm run test:firefox -- --engine  # also caption a clip, then break the engine and check it recovers
npm run try -- <url>              # watch a stream in a test browser and print captions and timings
npm run package                   # build and write web-ext-artifacts/*.xpi
```

Architecture, build details and how the engine keeps itself alive are in [BUILDING.md](BUILDING.md). Publishing steps are in [RELEASING.md](RELEASING.md).

## Licence

MIT. See [LICENSE](LICENSE).
