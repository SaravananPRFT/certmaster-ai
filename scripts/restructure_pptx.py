"""
Restructure CertMasterAI_UI_Walkthrough_v1.pptx (29-slide deck -> 30 slides):

Operations on current 1-based slide positions:
- Remove slide 9  (Result Screen old)
- Remove slide 17 (AI Assistant old) -> insert #22 + #23 (AI Asst landing + result)
- Remove slide 19 (Planner Plan old) -> insert #24 + #25 (new Planner screenshots)
- Remove slide 20 (unknown)
- After slide 4   -> insert #26 (Dashboard Domain Performance)
"""
import io
import re
import shutil
import zipfile
from pathlib import Path

BASE = Path(__file__).parent.parent
PPTX_PATH = BASE / "CertMasterAI_UI_Walkthrough_v1.pptx"
SCREENSHOTS_SRC = Path(r"C:\Users\saravanan.sankaran\Pictures\Screenshots")

NS_REL  = "http://schemas.openxmlformats.org/package/2006/relationships"
NS_R    = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
REL_SLIDE  = f"{NS_R}/slide"
REL_IMAGE  = f"{NS_R}/image"
REL_LAYOUT = f"{NS_R}/slideLayout"

# 0-based indices of slides to remove from current 29-slide deck
REMOVE_0BASED = {8, 16, 18, 19}   # slides 9, 17, 19, 20

# After which 0-based index to insert new slides
# (original index BEFORE any removal — these point into the 29-slide list)
# Each entry: (insert_after_0based_idx, [(filename, subtitle), ...])
INSERTS = {
    3:  [("Screenshot 2026-11-03 190605.png", "Dashboard - Domain Performance")],   # #26
    # "replace" insertions: inserted at the position where the removed slide was
    # i.e. they'll be appended right after index 15 (slide 16) since index 16 is removed
    # and right after index 17 (slide 18) since index 18 is removed
    # handled specially below
}

# New slides replacing removed slide 17 (0-based idx 16)
REPLACE_16 = [
    ("Screenshot 2026-11-03 190008.png", "AI Study Assistant"),
    ("Screenshot 2026-11-03 190051.png", "AI Assistant - Result"),
]

# New slides replacing removed slide 19 (0-based idx 18)
REPLACE_18 = [
    ("Screenshot 2026-11-03 185902.png", "Study Planner"),
    ("Screenshot 2026-11-03 185922.png", "Study Planner (cont.)"),
]

ALL_NEW_FILES = (
    [x[0] for x in INSERTS[3]]
    + [x[0] for x in REPLACE_16]
    + [x[0] for x in REPLACE_18]
)


def next_free_media(existing: set) -> str:
    i = 400
    while True:
        c = f"ppt/media/rst_img_{i}.png"
        if c not in existing:
            return c
        i += 1


def next_free_slide(existing: set) -> str:
    i = 300
    while True:
        c = f"ppt/slides/slide{i}.xml"
        if c not in existing:
            return c
        i += 1


def make_slide_rels(layout_target: str, media_name: str) -> bytes:
    return (
        "<?xml version='1.0' encoding='UTF-8'?>\n"
        f'<Relationships xmlns="{NS_REL}">'
        f'<Relationship Id="rId1" Type="{REL_LAYOUT}" Target="{layout_target}"/>'
        f'<Relationship Id="rId2" Type="{REL_IMAGE}" Target="../media/{media_name}"/>'
        f'</Relationships>'
    ).encode("UTF-8")


def main():
    for fname in ALL_NEW_FILES:
        if not (SCREENSHOTS_SRC / fname).exists():
            print(f"ERROR: missing {fname}")
            return

    backup = PPTX_PATH.with_suffix(".pptx.bak3")
    shutil.copy2(PPTX_PATH, backup)
    print(f"Backup: {backup.name}")

    original_bytes = PPTX_PATH.read_bytes()

    with zipfile.ZipFile(io.BytesIO(original_bytes)) as zin:
        all_names = set(zin.namelist())

        pres_xml  = zin.read("ppt/presentation.xml").decode("UTF-8")
        pres_rels = zin.read("ppt/_rels/presentation.xml.rels").decode("UTF-8")

        # Ordered list of (slide_id_str, pres_rid) from current deck
        orig_entries = re.findall(r'<p:sldId\s+id="(\d+)"\s+r:id="(rId\d+)"', pres_xml)
        print(f"Input slides: {len(orig_entries)}")

        # rId -> slide filename (just the basename)
        rid_to_fname = dict(re.findall(
            r'Id="(rId\d+)"[^>]+Target="slides/([^"]+)"', pres_rels
        ))

        # Template: use slide8.xml (0-based idx 7, always kept)
        tmpl_base = rid_to_fname[orig_entries[7][1]]
        tmpl_xml  = zin.read(f"ppt/slides/{tmpl_base}")
        tmpl_rels_raw = zin.read(f"ppt/slides/_rels/{tmpl_base}.rels")
        m = re.search(r'Type="[^"]*slideLayout[^"]*"\s+Target="([^"]+)"', tmpl_rels_raw.decode("UTF-8"))
        layout_target = m.group(1) if m else "../slideLayouts/slideLayout7.xml"

        # Max IDs
        max_sid = max(int(e[0]) for e in orig_entries)
        max_rid_num = max(int(x) for x in re.findall(r'Id="rId(\d+)"', pres_rels))

        working_names = set(all_names)
        overrides     = {}

        def alloc_new_slide(fname: str, subtitle: str):
            nonlocal max_sid, max_rid_num
            img_bytes  = (SCREENSHOTS_SRC / fname).read_bytes()
            slide_path = next_free_slide(working_names);  working_names.add(slide_path)
            base       = re.search(r'slide(\d+)\.xml', slide_path).group(0)
            rels_path  = f"ppt/slides/_rels/{base}.rels"
            media_path = next_free_media(working_names);  working_names.add(media_path)
            media_name = media_path.split("/")[-1]

            max_sid     += 1
            max_rid_num += 1
            slide_id  = str(max_sid)
            pres_rid  = f"rId{max_rid_num}"

            overrides[slide_path] = tmpl_xml
            overrides[rels_path]  = make_slide_rels(layout_target, media_name)
            overrides[media_path] = img_bytes

            print(f"  [NEW] {subtitle}: {slide_path} ({len(img_bytes):,} bytes)")
            return slide_id, pres_rid

        # Build the new ordered list of (slide_id, pres_rid)
        final_order = []   # list of (slide_id_str, pres_rid)
        kept_rids   = set()

        for i, (sid, rid) in enumerate(orig_entries):
            # Insert #26 after original index 3 (slide 4)
            if i == 3:
                final_order.append((sid, rid))
                kept_rids.add(rid)
                for fname, sub in INSERTS[3]:
                    final_order.append(alloc_new_slide(fname, sub))
                continue

            if i in REMOVE_0BASED:
                # Replace idx 16 with #22, #23
                if i == 16:
                    for fname, sub in REPLACE_16:
                        final_order.append(alloc_new_slide(fname, sub))
                # Replace idx 18 with #24, #25
                elif i == 18:
                    for fname, sub in REPLACE_18:
                        final_order.append(alloc_new_slide(fname, sub))
                # idx 8 and 19 just removed (no replacement)
                continue

            final_order.append((sid, rid))
            kept_rids.add(rid)

        print(f"Output slides: {len(final_order)}")

        # Build new sldIdLst
        new_sld_ids = "".join(
            f'<p:sldId id="{sid}" r:id="{rid}"/>'
            for sid, rid in final_order
        )
        pres_xml_new = re.sub(
            r'<p:sldIdLst>.*?</p:sldIdLst>',
            f'<p:sldIdLst>{new_sld_ids}</p:sldIdLst>',
            pres_xml,
            flags=re.DOTALL,
        )

        # Build new presentation.xml.rels:
        # Keep non-slide rels, rebuild slide rels from final_order
        non_slide = re.findall(
            r'<Relationship\b(?:(?!/>).)*(?:/>|>.*?</Relationship>)',
            pres_rels,
        )
        non_slide = [r for r in non_slide if '/relationships/slide"' not in r]

        # Map pres_rid -> slide file for final order
        new_rid_to_file = {}
        for sid, rid in final_order:
            if rid in rid_to_fname:
                new_rid_to_file[rid] = rid_to_fname[rid]

        # New slides allocated by alloc_new_slide are in overrides
        # Their pres_rid -> slide file mapping
        for name in list(overrides.keys()):
            if name.startswith("ppt/slides/slide") and not name.endswith(".rels"):
                # Find which pres_rid maps to this
                base = name.split("/")[-1]
                for sid, rid in final_order:
                    if rid not in rid_to_fname and rid not in new_rid_to_file:
                        new_rid_to_file[rid] = base

        # Actually, let's rebuild more cleanly:
        # final_order already has all (sid, rid) - for new slides, rid is rIdXXX (>29)
        # For new slides, the slide file is whatever alloc_new_slide created (in overrides)
        new_slide_files = {}  # rid -> basename for newly allocated slides
        new_rid_nums = set(range(max_rid_num - len(ALL_NEW_FILES) + 1, max_rid_num + 1))
        # Actually let me just track them differently
        allocated_entries = []  # (slide_id, pres_rid, slide_path) for new slides

        # Re-run allocation tracking: let's rebuild the mapping from overrides
        for path, data in overrides.items():
            if path.startswith("ppt/slides/slide") and not path.endswith(".rels"):
                base = path.split("/")[-1]
                # Find the pres_rid in final_order that maps to this base
                for sid, rid in final_order:
                    if rid not in rid_to_fname and new_rid_to_file.get(rid) == base:
                        new_slide_files[rid] = base
                        break

        # Build new_rid_to_file properly
        new_rid_to_file = {}
        for sid, rid in final_order:
            if rid in rid_to_fname:
                new_rid_to_file[rid] = rid_to_fname[rid]

        # For newly allocated slides, find matching slide file in overrides
        allocated_slide_bases = [
            p.split("/")[-1]
            for p in overrides
            if p.startswith("ppt/slides/slide") and not p.endswith(".rels")
        ]
        new_rids_in_order = [
            rid for sid, rid in final_order if rid not in rid_to_fname
        ]
        for rid, base in zip(new_rids_in_order, allocated_slide_bases):
            new_rid_to_file[rid] = base

        slide_rels_xml = [
            '<Relationship Id="{}" Type="{}" Target="slides/{}"/>'.format(
                rid, REL_SLIDE, new_rid_to_file[rid]
            )
            for _, rid in final_order
        ]

        pres_rels_new = (
            '<?xml version=\'1.0\' encoding=\'UTF-8\'?>\n'
            f'<Relationships xmlns="{NS_REL}">'
            + "".join(non_slide)
            + "".join(slide_rels_xml)
            + "</Relationships>"
        )

        overrides["ppt/presentation.xml"] = pres_xml_new.encode("UTF-8")
        overrides["ppt/_rels/presentation.xml.rels"] = pres_rels_new.encode("UTF-8")

        # Write new PPTX
        out_buf = io.BytesIO()
        with zipfile.ZipFile(out_buf, "w", compression=zipfile.ZIP_DEFLATED) as zout:
            for name in zin.namelist():
                if name in overrides:
                    zout.writestr(name, overrides.pop(name))
                else:
                    zout.writestr(name, zin.read(name))
            for name, data in overrides.items():
                zout.writestr(name, data)

    PPTX_PATH.write_bytes(out_buf.getvalue())
    print(f"\n[DONE] Saved {PPTX_PATH.name} with {len(final_order)} slides")


if __name__ == "__main__":
    main()
