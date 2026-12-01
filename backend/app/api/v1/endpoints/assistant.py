"""AI Study Assistant chat endpoint."""
import logging
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from typing import Optional
from app.services.generation.generator import generator
from app.services.certifications import get_certification_blueprint
from app.core.deps import get_current_user
from app.models.db_models import User

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/assistant", tags=["assistant"])


class ChatMessage(BaseModel):
    role: str  # "user" | "assistant"
    content: str


class ChatRequest(BaseModel):
    message: str
    exam_code: Optional[str] = None
    conversation_history: list[ChatMessage] = []


@router.post("/chat")
async def chat(req: ChatRequest, user: User = Depends(get_current_user)):
    blueprint = await get_certification_blueprint(req.exam_code or "") if req.exam_code else None

    exam_context = ""
    if blueprint:
        domains = blueprint.get("domains", [])
        domain_names = ", ".join(d["name"] for d in domains)
        exam_context = (
            f"\n\nThe user is studying for: {req.exam_code} — {blueprint.get('name', '')}"
            f"\nExam domains: {domain_names}"
            f"\nPassing score: {blueprint.get('passing_score', 700)}/1000"
            f", Duration: {blueprint.get('duration_minutes', 100)} minutes"
        )

    provider = blueprint.get("provider", "Microsoft") if blueprint else "Microsoft"
    provider_label_map = {
        "anthropic": "Anthropic Claude",
        "aws": "AWS",
        "google": "Google Cloud",
        "cncf": "Kubernetes/CNCF",
        "hashicorp": "HashiCorp",
        "salesforce": "Salesforce",
        "comptia": "CompTIA",
    }
    provider_label = provider_label_map.get(provider.lower(), provider)

    system_prompt = f"""You are CertMasterAI Assistant, an expert {provider_label} certification coach.{exam_context}

Your capabilities:
- Explain {provider_label} concepts clearly with real-world examples
- Generate practice questions with full explanations on demand
- Give exam strategy and study tips aligned to the exam objectives
- Clarify exam domain weightings and what each objective tests

Response guidelines:
- Use **bold** for key terms and service names
- Use bullet lists for comparisons and feature lists
- Use code blocks for CLI commands, configuration, or YAML
- Keep responses focused and under 400 words unless generating a practice question
- When generating a practice question, include: the question, 4 options (A-D), correct answer, and a clear explanation"""

    history_parts = []
    for msg in req.conversation_history[-8:]:
        label = "User" if msg.role == "user" else "Assistant"
        history_parts.append(f"{label}: {msg.content}")

    if history_parts:
        full_message = (
            "Previous conversation:\n"
            + "\n\n".join(history_parts)
            + f"\n\nUser: {req.message}"
        )
    else:
        full_message = req.message

    try:
        response_text = await generator._llm_generate(system_prompt, full_message)
    except RuntimeError as exc:
        logger.error("Assistant LLM unavailable: %s", exc)
        raise HTTPException(
            status_code=503,
            detail=(
                "No LLM provider is configured. Set AZURE_OPENAI_KEY / AZURE_OPENAI_ENDPOINT "
                "or ANTHROPIC_API_KEY in your backend .env file."
            ),
        ) from exc
    except Exception as exc:
        logger.exception("Assistant generation error: %s", exc)
        raise HTTPException(status_code=500, detail="The AI assistant encountered an unexpected error.") from exc

    return {"response": response_text, "exam_code": req.exam_code}
