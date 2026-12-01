"""Inspect PPT structure: list slides, shapes, and image info."""
from pptx import Presentation
from pptx.util import Inches
from pptx.enum.shapes import MSO_SHAPE_TYPE
import sys, os

pptx_path = r"C:\Users\saravanan.sankaran\AILearning\CertMasterAI\CertMasterAI_UI_Walkthrough_v1.pptx"
prs = Presentation(pptx_path)

for slide_num, slide in enumerate(prs.slides, 1):
    images = []
    for shape in slide.shapes:
        if shape.shape_type == MSO_SHAPE_TYPE.PICTURE:
            img = shape.image
            images.append(f"  img: {img.content_type} size={len(img.blob)} left={shape.left} top={shape.top} w={shape.width} h={shape.height}")
        elif hasattr(shape, 'name'):
            pass  # skip text
    if images or slide_num in [5, 6, 7, 9, 10, 11, 14]:
        title_text = ""
        for shape in slide.shapes:
            if shape.has_text_frame and shape.text.strip():
                title_text = shape.text.strip()[:60]
                break
        print(f"\nSlide {slide_num}: {title_text}")
        for img_info in images:
            print(img_info)
