"""Builds the app's bundled catalog from the SchoolVault website source.

Usage: python3 -I scripts/generate-catalog.py <website_root> <bank_manifest> src/data/generated
Reads catalog/bank/catalogue.py (courses, key points) and catalog/bank/items.py
(question templates) from the website code, plus the paper manifests.
"""
import importlib.util
import json
import random
import re
import sys
import unicodedata
from pathlib import Path

site, bank_manifest, out_dir = map(Path, sys.argv[1:4])
bank_dir = site / "catalog" / "bank"


def load(name):
    spec = importlib.util.spec_from_file_location(name, bank_dir / f"{name}.py")
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod
    spec.loader.exec_module(mod)
    return mod


items = load("items")
catalogue = load("catalogue")

TRACKS = [
    # slug, name, short_name, kind, curriculum, description  (from catalog/migrations/0003_seed_tracks.py)
    ("university", "Universities", "University", "tertiary", "NUC CCMAS",
     "Federal, state and private universities. Courses follow the NUC Core Curriculum (CCMAS)."),
    ("polytechnic", "Polytechnics", "Polytechnic", "tertiary", "NBTE curriculum",
     "National Diploma and Higher National Diploma courses on the NBTE curriculum."),
    ("college-of-education", "Colleges of Education", "College of Education", "tertiary", "NCCE minimum standards",
     "NCE courses on the NCCE minimum standards."),
    ("waec", "WAEC (WASSCE)", "WAEC", "exam", "WAEC syllabus", "West African Senior School Certificate Examination."),
    ("neco", "NECO (SSCE)", "NECO", "exam", "NECO SSCE syllabus",
     "National Examinations Council Senior School Certificate Examination."),
    ("nabteb", "NABTEB", "NABTEB", "exam", "NABTEB syllabus",
     "National Business and Technical Examinations Board (NBC/NTC)."),
    ("bece", "BECE (Junior WAEC / JSCE)", "BECE", "exam", "NERDC Basic Education Curriculum",
     "Basic Education Certificate Examination at the end of junior secondary school."),
    ("gcse", "GCSE / IGCSE", "GCSE", "exam", "GCSE subject specifications",
     "UK General Certificate of Secondary Education and international equivalents."),
    ("a-level", "A-Level", "A-Level", "exam", "A-Level subject specifications",
     "UK Advanced Level, taken by many Nigerian students for direct university entry."),
]


def slugify(value):
    """Django's slugify."""
    value = unicodedata.normalize("NFKD", str(value)).encode("ascii", "ignore").decode("ascii")
    value = re.sub(r"[^\w\s-]", "", value.lower())
    return re.sub(r"[-\s]+", "-", value).strip("-_")


def outline_items(outline):
    """Same parsing as Course.outline_items on the website."""
    lines = [ln.rstrip() for ln in (outline or "").splitlines()]
    out = []
    if any(ln.startswith("## ") for ln in lines):
        for raw in lines:
            ln = raw.strip()
            if ln.startswith("## "):
                out.append({"topic": ln[3:].strip(), "points": []})
            elif not out or not ln:
                continue
            elif ln.startswith("* "):
                body = ln[2:].strip()
                if body.endswith("—"):
                    body = body.rstrip("— ") + " — "
                name, sep, text = body.partition(" — ")
                out[-1]["points"].append({"name": name.strip() if sep else "", "text": (text if sep else name).strip(),
                                          "formulas": [], "notes": []})
            elif ln.startswith("= ") and out[-1]["points"]:
                out[-1]["points"][-1]["formulas"].append(
                    " · ".join(f.strip(" ;") for f in re.split(r"\s{3,}", ln[2:].strip()) if f.strip(" ;")))
            elif ln.startswith("> ") and out[-1]["points"]:
                out[-1]["points"][-1]["notes"].append(ln[2:].strip())
        return out
    for ln in lines:
        ln = ln.strip().lstrip("-• ")
        if not ln:
            continue
        topic, _, rest = ln.partition(":")
        out.append({"topic": topic.strip(), "points": [
            {"name": "", "text": p.strip(), "formulas": [], "notes": []} for p in rest.split(";") if p.strip()]})
    return out


def compact_points(topics):
    """Drops empty fields so the bundle stays small."""
    res = []
    for t in topics:
        pts = []
        for p in t["points"]:
            d = {"t": p["text"]}
            if p["name"]:
                d["n"] = p["name"]
            if p["formulas"]:
                d["f"] = p["formulas"]
            if p["notes"]:
                d["x"] = p["notes"]
            pts.append(d)
        res.append({"topic": t["topic"], "points": pts})
    return res


QUIZ_SIZE = 12


def build_quiz(track, course):
    templates = items.templates_for(course["pools"])
    if not templates:
        return []
    # A different seed from the website's paid practice papers, so the app's free quiz
    # never reproduces a paper students pay for.
    r = random.Random(f"examvault-app|{track}|{course['code']}")
    ctx = {"currency": catalogue.CURRENCY.get(track, "₦")}
    order = []
    while len(order) < QUIZ_SIZE:
        batch = templates[:]
        r.shuffle(batch)
        order += batch
    quiz, seen = [], set()
    for t in order[:QUIZ_SIZE]:
        for _ in range(8):
            it = t(r, ctx)
            if it.q not in seen:
                break
        seen.add(it.q)
        it = items.make_objective(it, r)
        quiz.append({"q": it.q, "o": it.options, "k": it.key, "s": it.work})
    return quiz


def paper_index(*manifests):
    found = {}
    for path in manifests:
        for m in json.loads(Path(path).read_text(encoding="utf-8")):
            label = m.get("session") or m.get("set_label") or ""
            if m.get("session") and m.get("set_label") == "Practice":
                label = f"{m['session']} practice"
            elif m.get("set_label", "").isdigit():
                label = f"{m['set_label']} examination"
            entry = {"label": label.strip() or "Questions and solutions", "scheme": bool(m.get("scheme"))}
            lst = found.setdefault((m["track"], m["code"]), [])
            if entry not in lst:
                lst.append(entry)
    return found


KP_DIR = site / "seed_data" / "keypoints"
KP_MAP = json.loads((KP_DIR / "map.json").read_text(encoding="utf-8"))

papers = paper_index(site / "seed_data" / "questions" / "manifest.json", bank_manifest)

tracks_out = []
courses_out = []
keypoints_out = {}
quiz_out = {}
faculty_slugs = {}
for slug, name, short, kind, curriculum, desc in TRACKS:
    tracks_out.append({"slug": slug, "name": name, "short": short, "kind": kind, "curriculum": curriculum,
                       "description": desc, "note": catalogue.NOTES.get(slug, "")})

taken = set()
for track, faculty, department, course in catalogue.iter_courses():
    code = " ".join(course["code"].upper().split())
    base = code if track == "university" else f"{track} {code}"
    cslug = slugify(base)
    n = 2
    while cslug in taken:
        cslug = f"{slugify(base)}-{n}"
        n += 1
    taken.add(cslug)
    fac_id = slugify(f"{track} {faculty}")
    dep_id = slugify(f"{track} {faculty} {department}")
    kp = compact_points(outline_items(course.get("outline")))
    extra = KP_MAP.get(f"{track}|{code}")
    outline = (course.get("outline") or "").strip()
    if extra and (KP_DIR / f"{extra}.md").exists() and (not outline or outline.startswith("## ")):
        # run_load_questions.py adds these key points to the course on the website
        kp = compact_points(outline_items((KP_DIR / f"{extra}.md").read_text(encoding="utf-8")))
    quiz = build_quiz(track, course)
    cid = slugify(f"{track} {code}")
    if kp:
        keypoints_out[cid] = kp
    if quiz:
        quiz_out[cid] = quiz
    courses_out.append({
        "id": cid,
        "track": track,
        "faculty": faculty,
        "facultyId": fac_id,
        "department": department,
        "departmentId": dep_id,
        "code": code,
        "title": course["title"],
        "level": course.get("level", 100),
        "semester": course.get("semester", ""),
        "free": bool(course.get("free")),
        "slug": cslug,
        "topics": len(kp),
        "quiz": len(quiz),
        "papers": papers.get((track, course["code"]), []) or papers.get((track, code), []),
    })

out_dir.mkdir(parents=True, exist_ok=True)
(out_dir / "catalog.json").write_text(json.dumps({"tracks": tracks_out, "courses": courses_out},
                                                 ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
(out_dir / "key-points.json").write_text(json.dumps(keypoints_out, ensure_ascii=False, separators=(",", ":")),
                                         encoding="utf-8")
(out_dir / "quiz.json").write_text(json.dumps(quiz_out, ensure_ascii=False, separators=(",", ":")),
                                   encoding="utf-8")
print("courses", len(courses_out), "with key points", len(keypoints_out), "with quiz", len(quiz_out),
      "with papers", sum(1 for c in courses_out if c["papers"]))
