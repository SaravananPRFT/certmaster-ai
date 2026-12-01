"""
Insert 6 new slides into CertMasterAI_UI_Walkthrough_v1.pptx after slide 9 (result screen).
New slides: study mode, practice mode, failed result, failed review, review cont., success result.
"""
import io
import re
import shutil
import zipfile
from pathlib import Path
from xml.etree import ElementTree as ET

BASE = Path(__file__).parent.parent
PPTX_PATH = BASE / "CertMasterAI_UI_Walkthrough_v1.pptx"
SCREENSHOTS_SRC = Path(r"C:\Users\saravanan.sankaran\Pictures\Screenshots")

# New slides to insert after position 9 (0-based index 8)
# Each: (label_text, subtitle, source_screenshot_filename)
NEW_SLIDES = [
    ("STUDENT\nPortal", "Exam - Study Mode",         "Screenshot 2026-11-03 182142.png"),
    ("STUDENT\nPortal", "Exam - Practice Mode",       "Screenshot 2026-11-03 182418.png"),
    ("STUDENT\nPortal", "Result - Failed Attempt",    "Screenshot 2026-11-03 183823.png"),
    ("STUDENT\nPortal", "Practice - Review Answers",  "Screenshot 2026-11-03 183947.png"),
    ("STUDENT\nPortal", "Practice - Review (cont.)",  "Screenshot 2026-11-03 184008.png"),
    ("STUDENT\nPortal", "Result - Passed",            "Screenshot 2026-11-03 184352.png"),
]

INSERT_AFTER_POSITION = 9  # 1-based slide position to insert after

# OOXML namespaces
NS_REL  = "http://schemas.openxmlformats.org/package/2006/relationships"
NS_R    = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
REL_SLIDE  = f"{NS_R}/slide"
REL_IMAGE  = f"{NS_R}/image"
REL_LAYOUT = f"{NS_R}/slideLayout"


def build_slide_rels(layout_target: str, image_media_name: str) -> bytes:
    """Build a minimal .rels XML for a new slide."""
    xml = (
        "<?xml version='1.0' encoding='UTF-8'?>\n"
        f'<Relationships xmlns="{NS_REL}">'
        f'<Relationship Id="rId1" Type="{REL_LAYOUT}" Target="{layout_target}" />'
        f'<Relationship Id="rId2" Type="{REL_IMAGE}" Target="../media/{image_media_name}" />'
        f'</Relationships>'
    )
    return xml.encode("UTF-8")


def build_slide_xml(template_xml: bytes, label_text: str, subtitle: str) -> bytes:
    """Clone the template slide XML, update label text and subtitle."""
    xml = template_xml.decode("UTF-8")

    # Replace "STUDENT\nPortal" or "ADMIN\nPortal" label
    xml = re.sub(
        r'(<a:t>)(STUDENT\nPortal|ADMIN\nPortal|STUDENT Portal|ADMIN Portal)(</a:t>)',
        lambda m: m.group(1) + label_text + m.group(3),
        xml,
    )

    # Replace subtitle text (the second text box which shows e.g. "Result Screen")
    # Find the subtitle textbox and update it
    subtitle_pattern = re.compile(
        r'(<a:t>)(Result Screen|Exam Player|Study Mode|Practice Mode|Explanation Panel'
        r'|Admin Dashboard|AI Assistant|Study Planner|Course Request|Login|Dashboard'
        r'|Exam Catalog|Exam Setup|Home Page|Admin Questions|Admin Knowledge'
        r'|Admin Sources|Admin Blueprint|Admin Analytics|Admin Generation'
        r'|Admin Course Requests|[^<]{3,60})(</a:t>)',
    )
    replaced = subtitle_pattern.sub(lambda m: m.group(1) + subtitle + m.group(3), xml, count=1)
    if replaced == xml:
        # If no subtitle found, try to replace any second <a:t> block
        pass  # keep original subtitle area
    xml = replaced

    return xml.encode("UTF-8")


def next_free_name(existing: set, prefix: str, ext: str) -> str:
    i = 200
    while True:
        candidate = f"ppt/media/{prefix}_{i}{ext}"
        if candidate not in existing:
            return candidate
        i += 1


def next_free_slide_name(existing: set) -> str:
    i = 100
    while True:
        candidate = f"ppt/slides/slide{i}.xml"
        if candidate not in existing:
            return candidate
        i += 1


def main():
    # Verify source screenshots exist
    for _, _, fname in NEW_SLIDES:
        src = SCREENSHOTS_SRC / fname
        if not src.exists():
            print(f"ERROR: Source screenshot not found: {src}")
            return

    backup = PPTX_PATH.with_suffix(".pptx.bak2")
    shutil.copy2(PPTX_PATH, backup)
    print(f"Backup: {backup.name}")

    original_bytes = PPTX_PATH.read_bytes()
    out_buf = io.BytesIO()

    with zipfile.ZipFile(io.BytesIO(original_bytes)) as zin:
        all_names = set(zin.namelist())

        # Read the template slide (slide9 = result screen, a STUDENT Portal slide)
        template_slide_xml = zin.read("ppt/slides/slide9.xml")
        template_rels_xml  = zin.read("ppt/slides/_rels/slide9.xml.rels")

        # Extract layout target from template .rels
        rels_root = ET.fromstring(template_rels_xml)
        layout_target = "../slideLayouts/slideLayout7.xml"
        for rel in rels_root:
            if rel.get("Type") == REL_LAYOUT:
                layout_target = rel.get("Target", layout_target)
                break

        # Read presentation.xml and its .rels
        pres_xml   = zin.read("ppt/presentation.xml").decode("UTF-8")
        pres_rels  = zin.read("ppt/_rels/presentation.xml.rels").decode("UTF-8")

        # Parse existing slide IDs and rIds from presentation.xml
        slide_id_entries = re.findall(r'<p:sldId id="(\d+)" r:id="(rId\d+)"/>', pres_xml)
        max_slide_id = max(int(x[0]) for x in slide_id_entries)

        # Parse existing rIds from presentation.rels to find max
        all_rids = re.findall(r'Id="(rId(\d+))"', pres_rels)
        max_rid_num = max(int(x[1]) for x in all_rids)

        # Build new slide entries
        new_entries = []  # (slide_xml_path, rels_path, media_path, new_media_name, slide_id, pres_rid)
        working_names = set(all_names)

        for i, (label, subtitle, screenshot_fname) in enumerate(NEW_SLIDES):
            # Unique names
            slide_path = next_free_slide_name(working_names)
            working_names.add(slide_path)
            rels_path  = slide_path.replace("ppt/slides/slide", "ppt/slides/_rels/slide").replace(".xml", ".xml.rels")
            media_path = next_free_name(working_names, "new_slide_img", ".png")
            working_names.add(media_path)

            slide_id = max_slide_id + 1 + i
            pres_rid_num = max_rid_num + 1 + i
            pres_rid = f"rId{pres_rid_num}"
            media_name = media_path.split("/")[-1]

            slide_xml = build_slide_xml(template_slide_xml, label, subtitle)
            rels_xml  = build_slide_rels(layout_target, media_name)
            img_bytes = (SCREENSHOTS_SRC / screenshot_fname).read_bytes()

            new_entries.append({
                "slide_path": slide_path,
                "rels_path":  rels_path,
                "media_path": media_path,
                "slide_xml":  slide_xml,
                "rels_xml":   rels_xml,
                "img_bytes":  img_bytes,
                "slide_id":   slide_id,
                "pres_rid":   pres_rid,
                "subtitle":   subtitle,
            })

        # Update presentation.xml: insert 6 new sldId entries after position INSERT_AFTER_POSITION
        insert_after_rid = slide_id_entries[INSERT_AFTER_POSITION - 1][1]  # rId of slide 9
        insert_marker = f'r:id="{insert_after_rid}"/>'
        new_sld_ids = "".join(
            f'<p:sldId id="{e["slide_id"]}" r:id="{e["pres_rid"]}"/>'
            for e in new_entries
        )
        pres_xml_updated = pres_xml.replace(
            insert_marker,
            insert_marker + new_sld_ids,
            1,
        )

        # Update presentation.xml.rels: add 6 new slide relationships
        new_rels_entries = "".join(
            '<Relationship Id="{}" Type="{}" Target="slides/{}"/>'.format(
                e["pres_rid"], REL_SLIDE, e["slide_path"].split("/")[-1]
            )
            for e in new_entries
        )
        pres_rels_updated = pres_rels.replace(
            "</Relationships>",
            new_rels_entries + "</Relationships>",
        )

        # Write new PPTX
        overrides = {
            "ppt/presentation.xml":          pres_xml_updated.encode("UTF-8"),
            "ppt/_rels/presentation.xml.rels": pres_rels_updated.encode("UTF-8"),
        }
        for e in new_entries:
            overrides[e["slide_path"]] = e["slide_xml"]
            overrides[e["rels_path"]]  = e["rels_xml"]
            overrides[e["media_path"]] = e["img_bytes"]

        with zipfile.ZipFile(out_buf, "w", compression=zipfile.ZIP_DEFLATED) as zout:
            for name in zin.namelist():
                if name in overrides:
                    zout.writestr(name, overrides.pop(name))
                else:
                    zout.writestr(name, zin.read(name))
            # Write new files not originally in archive
            for name, data in overrides.items():
                zout.writestr(name, data)

    PPTX_PATH.write_bytes(out_buf.getvalue())
    print(f"\n[DONE] Inserted {len(new_entries)} slides after position {INSERT_AFTER_POSITION}:")
    for e in new_entries:
        print(f"  Slide {e['slide_id']}: {e['subtitle']} ({len(e['img_bytes']):,} bytes)")
    print(f"Saved: {PPTX_PATH.name}")


if __name__ == "__main__":
    main()
