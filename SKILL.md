# Project Rules & Guidelines

## Core Pipeline Architecture
* **Goal:** Build an autonomous cold outreach system executing a sequential four-stage API pipeline (Targeting, Prospecting, Enrichment, Dispatch).
* **Execution:** The application must operate strictly as a single command-line program (CLI) driven by environment variables (`.env`).
* **Safety Protocol:** Implement a mandatory safety checkpoint requiring manual terminal confirmation (Y/N) from the user before executing the final Dispatch stage.

## ML & Deployment Standards
* **Local Edge ML Deployment:** Prioritize local edge execution for any integrated reasoning or generation components.
* **Model Formats:** Strictly prioritize quantized Small Language Models in GGUF format over cloud-based LLM API calls where feasible.
* **Acoustic/Voice Processing:** If audio processing is introduced to the pipeline, enforce the use of ONNX-optimized acoustic models to ensure performant edge execution.