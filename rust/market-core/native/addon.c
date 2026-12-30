// Thin Node-API bridge. No JS-owned pointers survive a synchronous call.
// The Rust buffer is per worker, bounded in prepare(), and never exposed to JS.
#include <node_api.h>
#include <stdbool.h>
#include <string.h>

extern unsigned abi_version(void);
extern double *prepare(size_t);
extern bool rolling_drawdowns(size_t, double);
extern bool moving_average(size_t);
extern bool ema_suffix(size_t, double);
extern bool summarize_stress(void);
extern bool peer_medians(void);
extern bool history_features(void);

static napi_value run(napi_env env, napi_callback_info info) {
    size_t argc = 4, len;
    napi_value argv[4], result;
    napi_typedarray_type type;
    uint32_t op, period;
    double scalar;
    void *data;
    if (napi_get_cb_info(env, info, &argc, argv, NULL, NULL) != napi_ok || argc != 4 ||
        napi_get_value_uint32(env, argv[0], &op) != napi_ok ||
        napi_get_value_uint32(env, argv[2], &period) != napi_ok ||
        napi_get_value_double(env, argv[3], &scalar) != napi_ok ||
        napi_get_typedarray_info(env, argv[1], &type, &len, &data, NULL, NULL) != napi_ok ||
        type != napi_float64_array || !data || !len) {
        napi_throw_type_error(env, NULL, "Expected operation, Float64Array, period and scalar");
        return NULL;
    }
    double *buf = prepare(len);
    if (!buf) {
        napi_throw_range_error(env, NULL, "Market batch exceeds native buffer limit");
        return NULL;
    }
    memcpy(buf, data, len * sizeof(double));
    bool ok = false;
    switch (op) {
        case 1: ok = rolling_drawdowns(period, scalar); break;
        case 2: ok = moving_average(period); break;
        case 3: ok = summarize_stress(); break;
        case 4: ok = peer_medians(); break;
        case 5: ok = ema_suffix(period, scalar); break;
        case 6: ok = history_features(); break;
    }
    if (ok) memcpy(data, buf, len * sizeof(double));
    napi_get_boolean(env, ok, &result);
    return result;
}

NAPI_MODULE_INIT() {
    if (abi_version() != 1) {
        napi_throw_error(env, NULL, "Invalid market-core ABI");
        return NULL;
    }
    napi_value fn;
    if (napi_create_function(env, "run", NAPI_AUTO_LENGTH, run, NULL, &fn) != napi_ok ||
        napi_set_named_property(env, exports, "run", fn) != napi_ok) return NULL;
    return exports;
}
