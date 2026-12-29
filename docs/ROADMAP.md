# Roadmap

A phase starts only when the previous one meets all of its criteria.

| Phase | Name | Done when (short) |
| --- | --- | --- |
| 0 | Skeleton | `npm run setup`, `npm run dev` and `npm test` work on Windows; two nodes can be connected on the canvas, saved and restored after a reload |
| 1 | Graph editor | Four node types dragged from a palette, edge types, inspector editing, validation errors shown, saved versions |
| 2 | Run engine | mock, ollama and claude_code runners, topological execution with loops, node state over WebSocket, run records |
| 3 | Checkpoints and replay | Pause and resume, continue after an engine restart, run history screen, re-run one node with its input fixed |
| 4 | Distillation loop template | Dataset fan-out, JSON grading with a condition loop, one human approval, JSONL export of passing data, the template runs to the end |
| 5 | A/B experiments | Two graph versions on the same N inputs; score and cost differences with 95% bootstrap confidence intervals |
| 6 | Resource scheduler | VRAM gauge, local models placed one after another, automatic checkpoint, wait and resume on a rate limit |
| 7 | Ablation, tuning, editing by sentence | Ablation experiments, automatic model search per node, router and parallel, graph changes in natural language |
| 8 | Training nodes (optional) | LoRA training on passing data → registered as an Ollama model → re-evaluation |

MVP = Phases 0 to 5.

After the roadmap above: an English interface beside the Korean one (version 0.2.0).
