// `lm generate` for Linux and anywhere with a BLAS: the same math and the same sampling as training/swift/Fast.swift,
// so the server writes what the Mac binary writes. Only generation. Build with OpenBLAS (see server/Dockerfile), or on a
// Mac: cc -O3 -DACCELERATE server/lm.c -framework Accelerate -o /tmp/lm
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#ifdef ACCELERATE
#include <Accelerate/Accelerate.h>
#else
#include <cblas.h>
#endif

#define V 8192
#define TOPK 40
static int D, HEADS, FF, LAYERS, HEAD;

typedef struct { char *name; float *w; long count; } Weight;
static Weight *weights; static int nweights;
static void die(const char *m, const char *a) { fprintf(stderr, "%s%s\n", m, a ? a : ""); exit(1); }
static void *zalloc(size_t n) { void *p = calloc(1, n ? n : 1); if (!p) die("out of memory", 0); return p; }
static char *slurp(const char *path, size_t *size) {
  FILE *f = fopen(path, "rb"); if (!f) die("cannot read ", path);
  fseek(f, 0, SEEK_END); long n = ftell(f); fseek(f, 0, SEEK_SET);
  char *b = zalloc(n + 1); if (fread(b, 1, n, f) != (size_t)n) die("short read ", path); fclose(f);
  *size = n; return b;
}
static Weight *find(const char *name) {
  for (int i = 0; i < nweights; i++) if (!strcmp(weights[i].name, name)) return &weights[i];
  die("checkpoint lacks ", name); return 0;
}
static float *W(const char *name) { return find(name)->w; }

// Weights: [u32 header length][json header][data]. Entries ["name", count] (float32) or ["name", count, channels, "row"|"col"] (int8 + float32 scales).
static void load(const char *path) {
  size_t size; unsigned char *d = (unsigned char *)slurp(path, &size);
  uint32_t len; memcpy(&len, d, 4);
  char *p = (char *)d + 4, *end = p + len; size_t at = 4 + len; int cap = 256;
  weights = zalloc(cap * sizeof(Weight));
  p = memchr(p, '[', end - p) + 1;                                   // the outer [
  for (;;) {
    char *open = memchr(p, '[', end - p); if (!open) break;
    char *q = memchr(open, '"', end - open) + 1, *q2 = memchr(q, '"', end - q);
    char *name = zalloc(q2 - q + 1); memcpy(name, q, q2 - q);
    p = q2 + 1; while (*p == ',' || *p == ' ') p++;
    long count = strtol(p, &p, 10), channels = 0; int byRow = 0;
    if (*p == ',') { p++; channels = strtol(p, &p, 10); char *a = memchr(p, '"', end - p) + 1; byRow = !strncmp(a, "row", 3); p = memchr(a, '"', end - a) + 1; }
    p = memchr(p, ']', end - p) + 1;
    float *w = zalloc(count * sizeof(float));
    if (channels) {
      long per = count / channels; float *scales = (float *)(d + at); at += channels * 4;
      int8_t *ints = (int8_t *)(d + at);
      for (long i = 0; i < count; i++) w[i] = (float)ints[i] * scales[byRow ? i / per : i % channels];
      at += count;
    } else { memcpy(w, d + at, count * 4); at += count * 4; }
    if (nweights == cap) { cap *= 2; weights = realloc(weights, cap * sizeof(Weight)); }
    weights[nweights++] = (Weight){ name, w, count };
  }
  free(d);
  D = (int)(find("embed")->count / V); FF = (int)(find("l0.ff.up")->count / D);
  LAYERS = 0;
  for (int i = 0; i < nweights; i++) { const char *s = weights[i].name; size_t l = strlen(s);
    if (l > 3 && !strcmp(s + l - 3, ".n1") && s[0] == 'l' && s[1] >= '0' && s[1] <= '9') LAYERS++; }
  HEADS = D / 64; HEAD = 64;
}

// ---- small JSON readers for [[int]] and [int]
static int *ints(char **pp, int *n) {
  char *p = *pp; while (*p && *p != '[') p++; p++;
  int cap = 64, c = 0; int *a = zalloc(cap * sizeof(int));
  for (;;) {
    while (*p == ' ' || *p == ',' || *p == '\n') p++;
    if (*p == ']' || !*p) { p++; break; }
    if (c == cap) { cap *= 2; a = realloc(a, cap * sizeof(int)); }
    a[c++] = (int)strtol(p, &p, 10);
  }
  *pp = p; *n = c; return a;
}

// ---- model
typedef struct { float *keys[64], *values[64]; int rows, length; float *cos, *sin; } Model;
static Model M;

static void gemm(const float *a, const float *b, float *out, int n, int i, int o, int transposed) {
  cblas_sgemm(CblasRowMajor, CblasNoTrans, transposed ? CblasTrans : CblasNoTrans, n, o, i, 1, a, i, b, transposed ? i : o, 0, out, o);
}
static void rms(const char *name, const float *x, float *out, int n) {
  float *w = W(name);
  for (int r = 0; r < n; r++) {
    float sq = 0; for (int i = 0; i < D; i++) sq += x[r * D + i] * x[r * D + i];
    float s = 1 / sqrtf(sq / D + 1e-6f);
    for (int i = 0; i < D; i++) out[r * D + i] = x[r * D + i] * s * w[i];
  }
}
static void rotate(float *x, int pos) {
  int half = HEAD / 2;
  for (int h = 0; h < HEADS; h++) { float *b = x + h * HEAD;
    for (int i = 0; i < half; i++) { float a = b[i], c2 = b[half + i], c = M.cos[pos * half + i], s = M.sin[pos * half + i]; b[i] = a * c - c2 * s; b[half + i] = a * s + c2 * c; } }
}
static void model_init(int rows, int length) {
  M.rows = rows; M.length = length;
  for (int l = 0; l < LAYERS; l++) { M.keys[l] = zalloc((size_t)rows * length * D * 4); M.values[l] = zalloc((size_t)rows * length * D * 4); }
  int half = HEAD / 2; M.cos = zalloc(length * half * 4); M.sin = zalloc(length * half * 4);
  for (int t = 0; t < length; t++) for (int i = 0; i < half; i++) { float a = (float)t / powf(10000, (float)i / (float)half); M.cos[t * half + i] = cosf(a); M.sin[t * half + i] = sinf(a); }
}
static void attention(int layer, const float *x, int n, const int *rowOf, const int *pos, float *result) {
  char nm[32];
  float *q = zalloc((size_t)n * D * 4), *k = zalloc((size_t)n * D * 4), *v = zalloc((size_t)n * D * 4), *o = zalloc((size_t)n * D * 4);
  snprintf(nm, sizeof nm, "l%d.att.q", layer); gemm(x, W(nm), q, n, D, D, 0);
  snprintf(nm, sizeof nm, "l%d.att.k", layer); gemm(x, W(nm), k, n, D, D, 0);
  snprintf(nm, sizeof nm, "l%d.att.v", layer); gemm(x, W(nm), v, n, D, D, 0);
  for (int r = 0; r < n; r++) {
    rotate(q + r * D, pos[r]); rotate(k + r * D, pos[r]);
    size_t at = ((size_t)rowOf[r] * M.length + pos[r]) * D;
    memcpy(M.keys[layer] + at, k + r * D, D * 4); memcpy(M.values[layer] + at, v + r * D, D * 4);
  }
  float *scores = zalloc((size_t)(M.length + 1) * 4);
  float scale = 1 / sqrtf((float)HEAD);
  for (int r = 0; r < n; r++) {
    int seen = pos[r] + 1; size_t start = (size_t)rowOf[r] * M.length * D;
    for (int h = 0; h < HEADS; h++) {
      const float *qh = q + r * D + h * HEAD; float peak = -INFINITY;
      for (int t = 0; t < seen; t++) { const float *kh = M.keys[layer] + start + (size_t)t * D + h * HEAD; float s = 0; for (int i = 0; i < HEAD; i++) s += kh[i] * qh[i]; s *= scale; scores[t] = s; if (s > peak) peak = s; }
      float total = 0; for (int t = 0; t < seen; t++) { scores[t] = expf(scores[t] - peak); total += scores[t]; }
      float *out = o + r * D + h * HEAD; for (int i = 0; i < HEAD; i++) out[i] = 0;
      for (int t = 0; t < seen; t++) { const float *vh = M.values[layer] + start + (size_t)t * D + h * HEAD; float c = scores[t] / total; for (int i = 0; i < HEAD; i++) out[i] += c * vh[i]; }
    }
  }
  snprintf(nm, sizeof nm, "l%d.att.o", layer); gemm(o, W(nm), result, n, D, D, 0);
  free(q); free(k); free(v); free(o); free(scores);
}
static void feed(int layer, const float *x, int n, float *result) {
  char nm[32];
  float *up = zalloc((size_t)n * FF * 4), *gate = zalloc((size_t)n * FF * 4);
  snprintf(nm, sizeof nm, "l%d.ff.up", layer); gemm(x, W(nm), up, n, D, FF, 0);
  snprintf(nm, sizeof nm, "l%d.ff.gate", layer); gemm(x, W(nm), gate, n, D, FF, 0);
  for (long i = 0; i < (long)n * FF; i++) gate[i] = gate[i] / (1 + expf(-gate[i])) * up[i];
  snprintf(nm, sizeof nm, "l%d.ff.down", layer); gemm(gate, W(nm), result, n, FF, D, 0);
  free(up); free(gate);
}
/// Adds these tokens to their rows and returns the final hidden state of each, [n, D].
static float *forward(const int *ids, int n, const int *rowOf, const int *pos) {
  float *embed = W("embed"), *h = zalloc((size_t)n * D * 4), *t = zalloc((size_t)n * D * 4), *a = zalloc((size_t)n * D * 4);
  char nm[32];
  for (int r = 0; r < n; r++) memcpy(h + r * D, embed + (size_t)ids[r] * D, D * 4);
  for (int l = 0; l < LAYERS; l++) {
    snprintf(nm, sizeof nm, "l%d.n1", l); rms(nm, h, t, n);
    attention(l, t, n, rowOf, pos, a); for (long i = 0; i < (long)n * D; i++) h[i] += a[i];
    snprintf(nm, sizeof nm, "l%d.n2", l); rms(nm, h, t, n);
    feed(l, t, n, a); for (long i = 0; i < (long)n * D; i++) h[i] += a[i];
  }
  free(t); free(a); return h;
}
static float *logits(const float *hidden, int n) {
  float *t = zalloc((size_t)n * D * 4), *out = zalloc((size_t)n * V * 4);
  rms("final.norm", hidden, t, n); gemm(t, W("embed"), out, n, D, V, 1); free(t); return out;
}
static void copy_row(int from, int to, int count) {
  for (int l = 0; l < LAYERS; l++) {
    memcpy(M.keys[l] + (size_t)to * M.length * D, M.keys[l] + (size_t)from * M.length * D, (size_t)count * D * 4);
    memcpy(M.values[l] + (size_t)to * M.length * D, M.values[l] + (size_t)from * M.length * D, (size_t)count * D * 4);
  }
}

// ---- sampling: splitmix64, same as Swift's RNG
typedef struct { uint64_t s; } Rng;
static uint64_t next(Rng *r) { r->s += 0x9E3779B97F4A7C15ULL; uint64_t z = r->s; z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9ULL; z = (z ^ (z >> 27)) * 0x94D049BB133111EBULL; return z ^ (z >> 31); }
static float unit(Rng *r) { return (float)(next(r) >> 40) / (float)(1 << 24); }
static void topk(const float *v, int *best) {
  int c = 0;
  for (int i = 0; i < V; i++) {
    float s = v[i];
    if (c == TOPK && s <= v[best[TOPK - 1]]) continue;
    int at = c; while (at > 0 && v[best[at - 1]] < s) at--;
    int top = c < TOPK ? c + 1 : TOPK;
    for (int j = top - 1; j > at; j--) best[j] = best[j - 1];
    best[at] = i; c = top;
  }
}

int main(int argc, char **argv) {
  const char *weightsPath = "", *promptsPath = "", *outPath = "gen.json", *bracesPath = ""; int maxNew = 200; float temperature = 0; uint64_t seed = 1;
  if (argc < 2 || strcmp(argv[1], "generate")) die("usage: lm generate --weights W --prompts P --max N --out O [--temperature T] [--seed S] [--braces B]", 0);
  for (int i = 2; i + 1 < argc; i += 2) {
    if (!strcmp(argv[i], "--weights")) weightsPath = argv[i + 1]; else if (!strcmp(argv[i], "--prompts")) promptsPath = argv[i + 1];
    else if (!strcmp(argv[i], "--out")) outPath = argv[i + 1]; else if (!strcmp(argv[i], "--braces")) bracesPath = argv[i + 1];
    else if (!strcmp(argv[i], "--max")) maxNew = atoi(argv[i + 1]); else if (!strcmp(argv[i], "--temperature")) temperature = (float)atof(argv[i + 1]);
    else if (!strcmp(argv[i], "--seed")) seed = strtoull(argv[i + 1], 0, 10);
  }
  load(weightsPath);
  size_t sz; char *text = slurp(promptsPath, &sz), *cur = text;
  int np = 0, pcap = 16; int **prompts = zalloc(pcap * sizeof(int *)); int *plen = zalloc(pcap * sizeof(int));
  while (*cur && *cur != '[') cur++; cur++;                         // outer [
  for (;;) { while (*cur == ' ' || *cur == ',' || *cur == '\n') cur++; if (*cur != '[') break;
    if (np == pcap) { pcap *= 2; prompts = realloc(prompts, pcap * sizeof(int *)); plen = realloc(plen, pcap * sizeof(int)); }
    prompts[np] = ints(&cur, &plen[np]); np++; }
  int *braces = 0, nb = 0;
  if (*bracesPath) { char *bt = slurp(bracesPath, &sz); char *bp = bt; braces = ints(&bp, &nb); }
  // Last 512 - maxNew tokens of each prompt.
  int keep = 512 - maxNew, longest = 1;
  for (int i = 0; i < np; i++) { if (plen[i] > keep) { prompts[i] += plen[i] - keep; plen[i] = keep; } if (plen[i] > longest) longest = plen[i]; }
  int length = longest + maxNew, B = np < 20 ? np : 20;
  model_init(B, length);
  int **outs = zalloc(np * sizeof(int *)); int *olen = zalloc(np * sizeof(int));
  for (int at = 0; at < np; at += B) {
    int rows = np - at < B ? np - at : B;
    int **produced = zalloc(rows * sizeof(int *)); int *plen2 = zalloc(rows * sizeof(int)); int *open = zalloc(rows * sizeof(int)); char *fin = zalloc(rows);
    Rng *rng = zalloc(rows * sizeof(Rng)); float *last = zalloc((size_t)rows * V * 4);
    for (int i = 0; i < rows; i++) { produced[i] = zalloc(maxNew * sizeof(int)); open[i] = 1; rng[i].s = seed * 0x100000001B3ULL + (uint64_t)(at + i) + 1; }
    for (int i = 0; i < rows; i++) {                                // read the prompts, rows with the same prompt share the work
      int same = -1;
      for (int j = 0; j < i && same < 0; j++) if (plen[at + j] == plen[at + i] && !memcmp(prompts[at + j], prompts[at + i], plen[at + i] * 4)) same = j;
      if (same >= 0) { copy_row(same, i, plen[at + i]); memcpy(last + (size_t)i * V, last + (size_t)same * V, V * 4); continue; }
      int n = plen[at + i]; int *rowOf = zalloc(n * 4), *pos = zalloc(n * 4);
      for (int t = 0; t < n; t++) { rowOf[t] = i; pos[t] = t; }
      float *hid = forward(prompts[at + i], n, rowOf, pos), *sc = logits(hid + (size_t)(n - 1) * D, 1);
      memcpy(last + (size_t)i * V, sc, V * 4); free(hid); free(sc); free(rowOf); free(pos);
    }
    for (int step = 0; step < maxNew; step++) {
      for (int i = 0; i < rows; i++) {
        if (fin[i]) continue;
        const float *l = last + (size_t)i * V; int nextId = 0;
        for (int v = 1; v < V; v++) if (l[v] > l[nextId]) nextId = v;
        if (temperature > 0 && at + i > 0) {
          int top[TOPK]; topk(l, top); float peak = l[top[0]], ch[TOPK], total = 0;
          for (int k = 0; k < TOPK; k++) { ch[k] = expf((l[top[k]] - peak) / temperature); total += ch[k]; }
          float left = unit(&rng[i]) * total; int pick = 0;
          while (pick < TOPK - 1 && left >= ch[pick]) { left -= ch[pick]; pick++; }
          nextId = top[pick];
        }
        if (nextId == V - 1) fin[i] = 1;
        else { produced[i][plen2[i]++] = nextId; if (braces) { open[i] += nextId < nb ? braces[nextId] : 0; if (open[i] <= 0) fin[i] = 1; } }
      }
      int active = 0; int *ids = zalloc(rows * 4), *rowOf = zalloc(rows * 4), *pos = zalloc(rows * 4), *who = zalloc(rows * 4);
      for (int i = 0; i < rows; i++) if (!fin[i]) { who[active] = i; ids[active] = produced[i][plen2[i] - 1]; rowOf[active] = i; pos[active] = plen[at + i] + plen2[i] - 1; active++; }
      if (active == 0 || step == maxNew - 1) { free(ids); free(rowOf); free(pos); free(who); break; }
      float *hid = forward(ids, active, rowOf, pos), *sc = logits(hid, active);
      for (int n = 0; n < active; n++) memcpy(last + (size_t)who[n] * V, sc + (size_t)n * V, V * 4);
      free(hid); free(sc); free(ids); free(rowOf); free(pos); free(who);
    }
    for (int i = 0; i < rows; i++) { outs[at + i] = produced[i]; olen[at + i] = plen2[i]; }
    free(plen2); free(open); free(fin); free(rng); free(last); free(produced);
  }
  FILE *f = fopen(outPath, "wb"); if (!f) die("cannot write ", outPath);
  fputc('[', f);
  for (int i = 0; i < np; i++) { if (i) fputc(',', f); fputc('[', f); for (int t = 0; t < olen[i]; t++) fprintf(f, t ? ",%d" : "%d", outs[i][t]); fputc(']', f); }
  fputc(']', f); fclose(f);
  return 0;
}
