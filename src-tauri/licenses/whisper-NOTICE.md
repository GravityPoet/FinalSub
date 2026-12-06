# whisper-cli Sidecar Notice

This project packages `whisper-cli` as a sidecar for ASR (Speech-to-Text) functionality.

## Source & Version
- **Upstream Repository**: [github.com/ggml-org/whisper.cpp](https://github.com/ggml-org/whisper.cpp)
- **Version / Tag**: `v1.9.6` (Commit `96ec4d9823e9d0211944172da35f9f29134af990`)
- **License**: MIT (See [whisper.cpp-LICENSE.txt](./whisper.cpp-LICENSE.txt))

## Binary Metadata & Compilation Details
The sidecars are reproducibly built by [`scripts/build-whisper-sidecars-macos.sh`](../../scripts/build-whisper-sidecars-macos.sh) from the pinned upstream archive.

- **Upstream archive SHA-256**: `4d46e659151f31535b3947e322a58b0c604d3cbe93dfb284294e989a19d25ad7`
- **Minimum macOS version**: `12.0` for both thin slices and the universal binary
- **Runtime linkage**: system libraries/frameworks only
- **Accelerate BLAS**: disabled because the current SDK exposes BLAS entry points with macOS 13.3 availability; CPU and Metal backends remain enabled
- **Code signing**: ad-hoc signed after each thin build and after universal merge

### Build Command
```bash
bash scripts/build-whisper-sidecars-macos.sh
```

The script downloads and verifies the pinned source archive, builds `arm64` and `x86_64` with `CMAKE_OSX_DEPLOYMENT_TARGET=12.0`, checks architectures and load commands with `lipo`/`vtool`, rejects non-system dynamic dependencies with `otool`, runs `--help` under both architectures, creates the universal binary, signs all outputs, and restores the previous sidecars if installation fails.

### File Integrity (SHA-256)
- **whisper-cli-aarch64-apple-darwin**: `229f0f9df357fe1ab7370fc0db265d02fba811ce738869bfbdc58d5b2e7779f6`
- **whisper-cli-x86_64-apple-darwin**: `0b7e32e6258855c28cab9ab7fa45d6f85b6b2355a8a4ad8b9489ee58573508e1`
- **whisper-cli-universal-apple-darwin**: `23c8e52a92b6937007011b6e2f51201d0f55eccfc9108dadc2e62b58b74604e6`
