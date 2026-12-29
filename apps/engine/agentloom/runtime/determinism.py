"""Which nodes of a graph may give a different result when the same input is run again. Shown in the run record.

A fixed seed does not make a local model repeatable: with the same request Ollama's answer depends on what the server
did before it (prompt cache, float order), measured in Phase 9 (docs/PROGRESS.md)."""

from ..graph.schema import Node


def may_vary(node: Node) -> str | None:
    """A short Korean reason, or None for a node whose output follows from its input."""
    if node.type == "session":
        if node.config.runner == "mock":
            return None
        if node.config.runner == "ollama":
            return "로컬 모델: 같은 seed·온도라도 서버 상태에 따라 답이 달라질 수 있습니다."
        return "외부 모델 호출: seed 를 지정할 수 없어 답이 달라질 수 있습니다."
    if node.type == "eval":
        return "로컬 모델을 다시 부르면 일부 문항의 답이 달라질 수 있습니다 (반복 횟수 k 로 확인)."
    if node.type == "train":
        return "GPU 학습은 같은 데이터·seed 라도 가중치가 완전히 같지 않을 수 있습니다."
    if node.type == "scicheck" and node.config.step in ("rollout", "analyze", "targeted_gen", "audit"):
        return "모델(학생·티처)을 부르는 단계라 다시 돌리면 결과가 달라질 수 있습니다."
    return None