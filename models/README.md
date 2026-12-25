Face models from OpenCV Zoo, used by `face-worker.js`.

- `yunet.onnx`: finds faces. MIT licence, Shiqi Yu. https://huggingface.co/opencv/face_detection_yunet
- `sface.onnx`: tells people apart. Apache 2.0 licence, Yaoyao Zhong and Weihong Deng. https://huggingface.co/opencv/face_recognition_sface

Changed from the originals: the graphs are simplified, and the SFace weights are stored in 16 bits to halve the download.
