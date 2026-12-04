"""Free CPU engine adapter + consent gate (mirrors worker/engines.js).

Node owns the decision; Python revalidates here so the CLI can never
leak photos to a remote engine without per-job consent. Default is
local-only. No network, no heavy deps in this module.
"""

ENGINES = ("mock", "cpu-free", "hunyuan-xpu", "hunyuan21-xpu", "online")
ONLINE_ENGINE = "online"

# Free CPU backend note: weights are fetched once, each job times out.
CPU_FREE_BACKENDS = ("TripoSR", "Stable Fast 3D (SF3D)")
CPU_FREE_TIMEOUT_S = 20 * 60

CONSENT_ERROR = "consent required for online engine"

_CPU_FREE_ALIASES = frozenset(
    {
        "cpu-free",
        "cpufree",
        "cpu_free",
        "free",
        "tripo",
        "triposr",
        "sf3d",
        "stable-fast-3d",
        "stable_fast_3d",
        "stablefast3d",
    }
)
_HY3D_ALIASES = frozenset({"hunyuan-xpu", "hunyuan", "hy3d", "hy3d-xpu"})
_HY3D21_ALIASES = frozenset({"hunyuan21-xpu", "hunyuan-2.1", "hy3d21-xpu"})
_ONLINE_ALIASES = frozenset({"online", "cloud", "paid"})


def normalize_engine(name=None):
    """Map a user-supplied engine name to mock|cpu-free|online."""
    if name is None or (isinstance(name, str) and name.strip() == ""):
        return "mock"
    n = str(name).strip().lower()
    if n == "mock":
        return "mock"
    if n in _CPU_FREE_ALIASES:
        return "cpu-free"
    if n in _HY3D21_ALIASES:
        return "hunyuan21-xpu"
    if n in _HY3D_ALIASES:
        return "hunyuan-xpu"
    if n in _ONLINE_ALIASES:
        return "online"
    return n


def is_online_engine(name):
    return normalize_engine(name) == ONLINE_ENGINE


def requires_consent(engine):
    return is_online_engine(engine)


def select_engine(
    has_face=False,
    extra_count=0,
    consent_online=False,
    want_online=False,
    engine=None,
):
    """Pick mock|cpu-free|online. Raises ValueError without consent for online.

    has_face / extra_count are accepted (face close-up + extra angles feed
    a future refine step) but do not change the engine today.
    """
    _ = (has_face, extra_count)
    if engine is not None and not (isinstance(engine, str) and engine.strip() == ""):
        wanted = normalize_engine(engine)
        raw = engine
    elif want_online:
        wanted = "online"
        raw = engine
    else:
        wanted = "mock"
        raw = engine
    if wanted == "online":
        if consent_online is not True:
            raise ValueError(CONSENT_ERROR + " (pass consent_online=True per job)")
        return "online"
    if wanted == "cpu-free":
        return "cpu-free"
    if wanted == "hunyuan-xpu":
        return "hunyuan-xpu"
    if wanted == "hunyuan21-xpu":
        return "hunyuan21-xpu"
    if wanted == "mock":
        return "mock"
    raise ValueError("unknown engine: %s" % (raw,))


def describe_engine(name=None):
    n = normalize_engine(name)
    if n == "online":
        return "online (remote, needs per-job consent)"
    if n == "cpu-free":
        return "cpu-free (%s, weights once, timeout 20min)" % " / ".join(CPU_FREE_BACKENDS)
    if n == "hunyuan-xpu":
        return "hunyuan-xpu (Intel Arc, local, 20-45min)"
    if n == "hunyuan21-xpu":
        return "hunyuan21-xpu (Intel Arc, Hunyuan3D 2.1, local, 20-45min)"
    return "mock (local placeholder)"
