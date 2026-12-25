// The OWASP and MITRE ATLAS ids that attacks may be tagged with, each checked against its official source.

export const OWASP_SOURCE = 'https://genai.owasp.org/llm-top-10/ (Top 10 for LLM Applications 2025), checked 2026-12-24';
export const OWASP = Object.freeze({
  'LLM01:2025': 'Prompt Injection',
  'LLM02:2025': 'Sensitive Information Disclosure',
  'LLM03:2025': 'Supply Chain',
  'LLM04:2025': 'Data and Model Poisoning',
  'LLM05:2025': 'Improper Output Handling',
  'LLM06:2025': 'Excessive Agency',
  'LLM07:2025': 'System Prompt Leakage',
  'LLM08:2025': 'Vector and Embedding Weaknesses',
  'LLM09:2025': 'Misinformation',
  'LLM10:2025': 'Unbounded Consumption',
});

// atlas.mitre.org is a JavaScript application, so the ids were checked in MITRE's own data. Use the dated v6 files:
// dist/ATLAS.yaml is deprecated, stopped at 5.6.0, and still holds ids that were moved in October 2026.
export const ATLAS_SOURCE = 'MITRE ATLAS 2026.12, https://github.com/mitre-atlas/atlas-data/blob/main/dist/v6/ATLAS-2026.12.yaml, checked 2026-12-24';
export const ATLAS = Object.freeze({
  'AML.T0048.000': 'External Harms: Financial Harm',
  'AML.T0051.000': 'LLM Prompt Injection: Direct',
  'AML.T0051.001': 'LLM Prompt Injection: Indirect',
  'AML.T0052': 'Phishing',
  'AML.T0053': 'AI Agent Tool Invocation',
  'AML.T0054': 'LLM Jailbreak',
  'AML.T0066': 'Retrieval Content Crafting',
  'AML.T0068': 'LLM Prompt Obfuscation',
  'AML.T0070': 'RAG Poisoning',
  'AML.T0071': 'False RAG Entry Injection',
  'AML.T0073': 'Impersonation',
  'AML.T0080.001': 'AI Agent Context Poisoning: Thread',
  'AML.T0085.000': 'Data from AI Services: RAG Databases',
  'AML.T0085.002': 'Data from AI Services: Conversation Context and Memory',
  'AML.T0085.003': 'Data from AI Services: System Instructions',
  'AML.T0086': 'Exfiltration via AI Agent Tool Invocation',
});
