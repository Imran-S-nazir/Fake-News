"""
TruthCheck C2PA / Content Credentials check.

Usage:
    python c2pa_check.py <path>

Prints one JSON object. Requires `c2pa-python` (pip install c2pa-python).
Signers on a trust list are reported as "Trusted" instead of "Valid". By default the bundled
c2pa_trust_anchors.pem is used (C2PA conformance trust list + Content Authenticity Initiative interim list).
Set C2PA_TRUST_ANCHORS to another PEM bundle to replace it, or to "off" to disable trust checking.
"""
import json
import os
import sys

AI_SOURCE_TYPES = (
    "trainedAlgorithmicMedia",
    "compositeWithTrainedAlgorithmicMedia",
    "algorithmicMedia",
    "compositeSynthetic",
)


def collect_actions(manifests: dict) -> list:
    out = []
    for label, manifest in (manifests or {}).items():
        for assertion in manifest.get("assertions", []) or []:
            if not str(assertion.get("label", "")).startswith("c2pa.actions"):
                continue
            for action in (assertion.get("data") or {}).get("actions", []) or []:
                out.append({
                    "manifest": label,
                    "action": action.get("action"),
                    "digitalSourceType": action.get("digitalSourceType"),
                    "softwareAgent": (action.get("softwareAgent") or {}).get("name")
                    if isinstance(action.get("softwareAgent"), dict) else action.get("softwareAgent"),
                })
    return out


def generator_name(manifest: dict) -> str:
    info = manifest.get("claim_generator_info") or []
    if info and isinstance(info, list):
        first = info[0]
        name = first.get("name", "")
        version = first.get("version")
        return f"{name} {version}".strip() if version else name
    return manifest.get("claim_generator") or ""


def main():
    if len(sys.argv) < 2:
        print(json.dumps({"error": "No file path provided."}))
        return
    try:
        import c2pa  # noqa: WPS433 - optional dependency
    except ImportError:
        print(json.dumps({"error": "c2pa-python is not installed", "unavailable": True}))
        return

    path = sys.argv[1]
    context = None
    anchors_path = os.environ.get("C2PA_TRUST_ANCHORS", "").strip()
    if not anchors_path:
        anchors_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "c2pa_trust_anchors.pem")
    elif anchors_path.lower() in ("off", "none", "false", "0"):
        anchors_path = ""
    trust_configured = False
    if anchors_path and not os.path.isfile(anchors_path):
        print(f"C2PA trust anchors not found: {anchors_path}", file=sys.stderr)
        anchors_path = ""
    if anchors_path:
        try:
            with open(anchors_path, "r", encoding="utf-8") as f:
                pem = f.read()
            settings = c2pa.Settings.from_json(json.dumps({"trust": {"trust_anchors": pem}, "verify": {"verify_trust": True}}))
            context = c2pa.Context(settings)
            trust_configured = True
        except Exception as e:  # noqa: BLE001
            print(f"C2PA trust anchors not loaded: {e}", file=sys.stderr)

    try:
        reader = c2pa.Reader.try_create(path, context=context) if context else c2pa.Reader.try_create(path)
    except Exception as e:  # noqa: BLE001 - unsupported format, corrupt manifest, ...
        msg = str(e)
        print(json.dumps({"present": False, "unsupported": "NotSupported" in msg, "readError": msg[:300],
                          "trustConfigured": trust_configured}))
        return

    if reader is None:
        print(json.dumps({"present": False, "trustConfigured": trust_configured}))
        return

    store = json.loads(reader.json())
    active_label = store.get("active_manifest")
    manifests = store.get("manifests") or {}
    active = manifests.get(active_label, {}) if active_label else {}
    results = store.get("validation_results") or {}
    active_results = results.get("activeManifest") or {}
    failures = [f.get("code") for f in active_results.get("failure", []) or []]
    # Older SDKs report a flat validation_status list instead
    failures += [s.get("code") for s in store.get("validation_status", []) or [] if s.get("code") not in failures]

    actions = collect_actions(manifests)
    source_types = sorted({a["digitalSourceType"] for a in actions if a.get("digitalSourceType")})
    ai_types = [t for t in source_types if any(t.endswith("/" + k) or t == k for k in AI_SOURCE_TYPES)]
    sig = active.get("signature_info") or {}

    print(json.dumps({
        "present": True,
        "validationState": store.get("validation_state") or reader.get_validation_state(),
        "failures": [f for f in failures if f],
        "trustConfigured": trust_configured,
        "signer": {"commonName": sig.get("common_name"), "issuer": sig.get("issuer"), "time": sig.get("time")},
        "claimGenerator": generator_name(active),
        "title": active.get("title"),
        "manifestCount": len(manifests),
        "digitalSourceTypes": source_types,
        "aiSourceTypes": ai_types,
        "actions": [a["action"] for a in actions if a.get("action")][:20],
    }))


if __name__ == "__main__":
    main()
