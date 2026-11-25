# Sano Local.TTS

Create English voiceovers and timed captions in your browser. The studio serves its own speech models and processes your scripts and audio on your device. [Open the studio](https://dskhanal.github.io/SanoLocalTTS/)

## Use the studio

- **Narrate a script.** Choose a voice by English accent. Edit or delete the `[pause 2s]` markers at either end, then select **Generate voiceover**. The studio remembers your voice settings for new pages.
- **Create a dialogue.** Choose a **Dialogue theme** and load its starter, or write one turn per line (for example, `[Alex:] Welcome!`). Set each speaker’s voice, emotion, pitch and speed. Use **Preview sample** on a speaker’s card to hear their settings, then select **Generate dialogue**. The labels appear in captions. Only the dialogue after each label is spoken.
- **Add music and effects.** Open **Music and sound effects**, choose `[intro]`, `[outro]`, `[thunder]`, `[drumroll]`, `[claps]` or `[whistle]`, set its volume and automatic fades, then preview and insert the cue. **Upload audio** replaces that sample on the current page. Choose **Add a new cue…** to give an uploaded file its own marker, such as `[sound-bells]`. In a matched voiceover, the clip must fit inside its caption.
- **Export audio and captions.** Save narration as WAV. In **Captions**, keep the original spelling or choose **English (US)** or **English (UK)** to adapt common spellings before exporting SRT or WebVTT. To caption existing audio, choose **Record audio → Open audio file**.
- **Save a project.** Use **Project mode** for multiple scripts. **Save JSON** lets you resume editing. **Download all** collects the pages and their exports into a ZIP.
- **Match a recording.** Open or record audio, then select **Review captions**. Edit the transcript and choose a replacement voice. Adjust the suggested emotion, pitch, speed, natural delivery, volume and fades, then select **Generate matched voiceover**. Download the new WAV with the original caption timing, gaps and total duration.

## Run locally

With Node.js 22 installed, run these commands and open the address Vite prints.

```sh
npm ci
npm run dev
```

The first run downloads the models. For production, run `npm run build` and host `dist/` over HTTPS. For GitHub Pages, select **Settings → Pages → Source → GitHub Actions**. Pushes to `main` trigger deployment.

## PowerPoint

On Windows with Microsoft 365, run `.\setup.ps1` once, then `.\start.ps1` from PowerShell. Upload `manifest.xml` through **My Add-ins → Upload My Add-in**. Choose **Get selected text** to narrate slide text, then insert the exported WAV with **Insert → Audio**.

## Model credits

American and British voices use Kokoro. Whisper Tiny English supplies transcription. [Kokoro](https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX) · [Whisper](https://huggingface.co/Xenova/whisper-tiny.en)

The Australian voices use Data Craftsman Australia’s unmodified Piper model under CC BY 4.0. [Model](https://huggingface.co/DataCraftsmanAustralia/piper-en_AU-librivox-medium) · [Narrator credits](https://huggingface.co/DataCraftsmanAustralia/piper-en_AU-librivox-medium/blob/main/ATTRIBUTION.md) · [Licence](https://creativecommons.org/licenses/by/4.0/)

The international pack adds New Zealand, Indian, South African, Canadian, Irish, Northern Irish, Scottish and Welsh English. On first preview or generation, the studio serves a shared 145 MB speech model and a 4 MB pronunciation dictionary for all 14 voices. [Voice credits and licences](public/models/vctk-NOTICE.txt)
