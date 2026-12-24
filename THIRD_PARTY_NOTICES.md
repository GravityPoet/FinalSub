# Third Party Notices

This document details the licensing information and copyrights of third-party open-source components and baseline projects utilized in FinalSub.

---

## 1. SmartSub (妙幕)

FinalSub's early architectural design and baseline capabilities were built upon concepts and structures from the open-source project **SmartSub**, which is licensed under the MIT License.

FinalSub uses **keepawake 0.6.0** by Segev Finer to hold native idle-sleep assertions while media work is running. keepawake is licensed under the MIT License; its license is bundled at `src-tauri/licenses/keepawake-LICENSE.txt`.

- **Upstream Project**: [SmartSub](https://github.com/buxuku/SmartSub)
- **License**: MIT License
- **Copyright Notice**: Copyright (c) 2024 Lin Xiaodong

### License Text (MIT)

```text
MIT License

Copyright (c) 2024  Lin Xiaodong

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

---

## 2. Speaker voiceprint model (downloaded on demand)

Telling speakers apart uses a voiceprint model that is **not bundled** with FinalSub. The app downloads it from the upstream release the first time the feature is used, and checks its size and SHA-256 before every use.

- **File**: `3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx`
- **Model**: [CAM++ Chinese-English speaker verification](https://www.modelscope.cn/models/iic/speech_campplus_sv_zh_en_16k-common_advanced) from [3D-Speaker](https://github.com/modelscope/3D-Speaker), licensed under the Apache License 2.0
- **ONNX export and hosting**: [sherpa-onnx speaker recognition models](https://github.com/k2-fsa/sherpa-onnx/releases/tag/speaker-recongition-models)
