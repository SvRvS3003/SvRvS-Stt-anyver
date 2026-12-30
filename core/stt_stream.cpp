// language: C++, file: stt_stream.cpp, target: Windows 11, MSVC (vcvars64)
// Jonli TinyASR streaming: stdin dan 16 kHz mono float32 PCM, stdout ga real-time JSON hodisalar.
// partial = gapirayotganda paydo bo'ladigan so'zlar; commit = yakunlangan so'zlar; eou = gap tugashi.
#include "tinyasr.h"
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>
#include <windows.h>
#include <fcntl.h>
#include <io.h>

static double MonotonicSec() {
    LARGE_INTEGER f, t;
    QueryPerformanceFrequency(&f);
    QueryPerformanceCounter(&t);
    return (double)t.QuadPart / (double)f.QuadPart;
}

int main(int argc, char** argv) {
    _setmode(_fileno(stdin), _O_BINARY);
    if (argc < 5) {
        fprintf(stderr, "foydalanish: stt_stream <model.tzf> <silero_vad.onnx> <tinypar.tpar> <lang>\n");
        return 2;
    }
    const char* model = argv[1];
    const char* vad = argv[2];
    const char* para = argv[3];
    std::string lang = argv[4];

    char err[512] = {};
    tinyasr_models* m = tinyasr_load_file(model, vad, err, sizeof err);
    if (!m) { fprintf(stderr, "model yuklanmadi: %s\n", err); return 1; }
    if (para && *para && !tinyasr_set_para_file(m, para, err, sizeof err))
        fprintf(stderr, "tinypar: %s\n", err);
    tinyasr_set_threads(m, 4);
    if (lang == "auto" || lang.empty()) lang = tinyasr_lang(m, 0);

    tinyasr_session* s = tinyasr_session_new(m, lang.c_str(), MonotonicSec, 4, 0, err, sizeof err);
    if (!s) { fprintf(stderr, "sessiya: %s\n", err); tinyasr_free(m); return 3; }
    printf("{\"type\":\"ready\",\"lang\":\"%s\",\"chunk_ms\":%u,\"version\":%u}\n",
           tinyasr_session_lang(s), tinyasr_chunk_ms(m), tinyasr_version());
    fflush(stdout);

    const size_t chunk = 16000 * 320 / 1000; // 5120 sample = 320 ms
    std::vector<float> pcm(chunk);
    for (;;) {
        size_t got = fread(pcm.data(), sizeof(float), chunk, stdin);
        if (got > 0) {
            const char* ev = tinyasr_session_push(s, pcm.data(), got);
            if (ev && *ev && strcmp(ev, "[]") != 0) {
                printf("{\"type\":\"events\",\"data\":%s}\n", ev);
                fflush(stdout);
            }
        }
        if (got < chunk) break;
    }
    const char* ev = tinyasr_session_finish(s);
    if (ev && *ev && strcmp(ev, "[]") != 0) {
        printf("{\"type\":\"events\",\"data\":%s}\n", ev);
        fflush(stdout);
    }
    printf("{\"type\":\"done\"}\n");
    fflush(stdout);
    tinyasr_session_free(s);
    tinyasr_free(m);
    return 0;
}
