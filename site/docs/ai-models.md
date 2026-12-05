---
title: AI models
nav: AI models
order: 7
---
# AI models

![Choosing a provider and model for each job](../assets/shots/ai-models.webp){.shot-wide}

Derek uses AI for three jobs. Each can use a different provider and model, so you can put a cheap model on the job that runs most often and a stronger one on the brief.

| Job | When it runs | Pick |
|---|---|---|
| **Live notes** | On every turn, as it's said | A fast, cheap model |
| **Questions** | About every 30 seconds. Also turns a position description into a checklist | A model with good judgement |
| **Brief** | Once, after the meeting | Your best model |

Speech to text doesn't use these. It always runs on your computer.

## Providers

Open **AI models** in the main window. **Anthropic**, **OpenAI** and **OpenRouter** are listed already. To add another, choose it under **Add a provider…** and click **Add**:

- **Anthropic** (Claude), **OpenAI**, **Google Gemini**, **Mistral**, **Groq**, **DeepSeek**, **xAI**, **Together** and **Fireworks**;
- **OpenRouter**, which gives you models from many companies with one key;
- **Ollama** and **LM Studio**, which run models on your own computer;
- **Any OpenAI-compatible server**, by its address: vLLM, LiteLLM, or a company AI gateway.

For each provider, paste its API key and click **Save key**. The card shows where to get a key. Keys are kept in your Mac's Keychain, or encrypted with Windows' protection for your account. Remove a provider you don't use with **Remove**.

## Choose a model for each job

At the top of **AI models**, choose a provider and a model for each job. The model box suggests the provider's models; you can also type any model name, such as `vendor/model` on OpenRouter.

Click **Test** to send one small request. It checks the key, the model, and that the model can return structured answers. A job that isn't set up shows why, for example "Add a key for OpenAI".

## Run everything on your computer {#local}

With [Ollama](https://ollama.com) or [LM Studio](https://lmstudio.ai), nothing leaves your computer.

1. Install one, download a model in it, and start it. In LM Studio, start the local server.
2. In Derek, add **Ollama** or **LM Studio**, click **Load models**, and choose it for each job.

Local models need to be fairly capable to write good questions and briefs. Larger models do better; small ones may struggle.

[Local-only clients](settings.html) always use only providers on your computer.

## When the AI is slow or fails

If a request fails or takes too long, Derek uses his built-in rules for that moment and carries on, so the meeting keeps going. A job with no working model uses the built-in rules all the time. They work, but their questions are much more generic.

## What it costs

You pay your provider for what you use. Live notes run on every turn, so a cheap, fast model there keeps the cost of a meeting low. Your provider's dashboard shows your usage.
