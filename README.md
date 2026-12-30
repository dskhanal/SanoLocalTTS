# Sano Local.TTS

Create English voiceovers and timed captions in your browser. The studio serves its own speech models and processes your scripts and audio on your device. [Open the studio](https://dskhanal.github.io/SanoLocalTTS/)

## Use the studio

Open **Help** beside **Ask Sano** for the searchable [studio guide](help.html). Choose a colour theme beside **Install Studio**. This browser remembers your choice across the editor, Downloads and Help.

- **Ask Sano.** Try “Australian voices” followed by “Only offline”, “Fit this into 30 seconds”, or “Which pages need audio?” Search a phrase in your audiobook and choose **Play from** to hear the matching caption. Queries stay in the browser and clear when you close the panel.
- **Search an audiobook.** In **Audiobook Project**, use **Search scripts or titles** above the page list. Choose a highlighted passage to select the words in the editor. Use the arrows to step through matches across chapters.
- **Narrate a script.** Paste or import up to 60,000 characters between the pause markers. Long scripts render in sections using local browser storage and produce one continuous WAV and caption timeline. Choose a voice by English accent. Edit or delete the `[pause 2s]` markers at either end, then select **Generate voiceover**. Under **Voice settings**, choose **Soften breaths at sentence and script endings** to reduce quiet breath tails. You can adjust a generated narration’s strength without moving its captions. The studio remembers your voice settings for new pages.
- **Create a dialogue.** Choose a **Dialogue theme** and load its starter, or write one turn per line (for example, `[Alex:] Welcome!`). Set each speaker’s voice, emotion, pitch and speed. Use **Preview sample** on a speaker’s card to hear their settings, then select **Generate dialogue**. After generating the dialogue, edit a speaker’s line in the script and leave the cursor on it. **Preview line** auditions that turn. **Regenerate line** replaces it and shifts subsequent captions to the new timing. Use **Add line** to draft a turn, then **Insert into audio** to add it to the track. **Remove line** deletes the selected turn and closes the gap in the audio and captions. Choose **Soften breaths at sentence and line endings** to reduce quiet breaths between sentences in the same turn and after the final word. Changing the strength also updates an existing dialogue without resynthesizing speech or moving captions. The labels appear in captions. Only the dialogue after each label is spoken.
- **Add music and effects.** Open **Music and sound effects**, choose `[intro]`, `[outro]`, `[thunder]` or `[whistle]`, set its volume and automatic fades, then preview and insert the cue. **Upload audio** replaces that sample on the current page. Choose **Add a new cue…** to give an uploaded file its own marker, such as `[sound-bells]`. In a matched voiceover, the clip must fit inside its caption.
- **Export audio and captions.** Save narration as WAV. In **Captions**, keep the original spelling or choose **English (US)** or **English (UK)** to adapt common spellings before exporting SRT or WebVTT. To caption existing audio, choose **Record audio → Open audio file**.
- **Save an audiobook.** Use **Audiobook Project → Save** to save a browser copy and download audiobook JSON. **Open** lists saved audiobooks and includes a four-chapter sample with audio. Recording or importing audio, generating narration, dialogue or a matched voiceover, and inserting or regenerating a dialogue line automatically select that track for the chapter. Previews leave the selection unchanged. In **Download / Publish → Chapter list and order**, you can override the selection, skip a chapter or change the order. A chapter you explicitly skip stays skipped when you add new audio. You can also export individual pages or set the gap between chapters. Download a continuous WAV with captions, a SCORM package or a web player.
- **Match a recording.** Open or record audio, then select **Review captions**. Edit the transcript and choose a replacement voice. Adjust the suggested emotion, pitch, speed, natural delivery, volume and fades, then select **Generate matched voiceover**. Use **Soften breaths at sentence and caption endings** to adjust the replacement voice before or after generation. Download the new WAV with the original caption timing, gaps and total duration.

The four built-in cues use CC0 audio, edited to fit the studio’s cue lengths. The intro and outro use AntumDeluge’s [guitar strums](https://opengameart.org/content/guitar-0). Joseph Sardin supplied the [thunderclap](https://bigsoundbank.com/thunder-2-s3113.html) and [human whistle](https://bigsoundbank.com/whistling-in-the-mouth-s1173.html).

## Install and use offline

Open the studio over HTTPS or localhost and choose **Install studio** when available, or use your browser’s install menu. On iPhone or iPad, choose **Share → Add to Home Screen**. On its first online launch, the installed app downloads Heart, Alloy, Fable and Whisper, reusing files already on the device. **Help** shows when the studio is ready to reopen offline. Expand **Download for offline use**, select voices and/or **Whisper · English captions**, then choose **Download selected**. Choose **Remove selected** to free the space shown on the button. Shared models stay until you remove their last saved voice. For older Australian or international packs without individual selection records, the picker keeps all previously available voices marked as saved. Clearing the browser’s site data removes these downloads.

## Run locally

With Node.js 22 installed, run these commands and open the address Vite prints.

```sh
npm ci
npm run dev
```

The first run downloads the models. To test installation locally, run `npm run build` followed by `npx vite preview`. For production, run `npm run build` and host `dist/` over HTTPS. For GitHub Pages, select **Settings → Pages → Source → GitHub Actions**. Pushes to `main` trigger deployment.

## PowerPoint

On Windows with Microsoft 365, run `.\setup.ps1` once, then `.\start.ps1` from PowerShell. Upload `manifest.xml` through **My Add-ins → Upload My Add-in**. Choose **Get selected text** to narrate slide text, then insert the exported WAV with **Insert → Audio**.

## Model credits

American and British voices use Kokoro. Whisper Tiny English supplies transcription. [Kokoro](https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX) · [Whisper](https://huggingface.co/Xenova/whisper-tiny.en)

The Australian voices use Data Craftsman Australia’s unmodified Piper model under CC BY 4.0. [Model](https://huggingface.co/DataCraftsmanAustralia/piper-en_AU-librivox-medium) · [Narrator credits](https://huggingface.co/DataCraftsmanAustralia/piper-en_AU-librivox-medium/blob/main/ATTRIBUTION.md) · [Licence](https://creativecommons.org/licenses/by/4.0/)

The international pack adds New Zealand, Indian, South African, Canadian, Irish, Northern Irish, Scottish and Welsh English. On first preview or generation, the studio serves a shared 145 MB speech model and a 4 MB pronunciation dictionary for all 14 voices. [Voice credits and licences](public/models/vctk-NOTICE.txt)

## XSano voices — runtime V0.4.6
Under **No region specific**, choose XSano-Female-English-8-bit-94M-ONNX or XSano-Male-English-8-bit-94M-ONNX. Both profiles use the same 94 MB (rounded) asset pack. The current runtime incorporates the audited /oy/ vowel correction, syllabic consonant compatibility for button/cotton/kitten/written, and word-level pronunciation improvements for payroll, overture, and piezoelectric. Standard is the default; Tidy pauses remains available. Existing takes and voice IDs are preserved; older saved conversational settings default to Standard on restore. Existing cached model bytes are reused. XSano is derived from [Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M), modified for these two voice profiles; see the [Apache 2.0 license](public/models/xsano/model/KOKORO-LICENSE.txt) and [runtime manifest](public/models/xsano/model/manifest.json). The catalogue group does not guarantee accent neutrality.
