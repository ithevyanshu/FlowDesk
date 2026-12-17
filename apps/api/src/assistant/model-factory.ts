import { Injectable } from '@nestjs/common';
import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import type { LanguageModel } from 'ai';
import type { AiProvider } from '../database/schema.js';

/** Builds an agent's model from its provider, model id and the workspace's own key. Tests swap in fakes. */
@Injectable()
export class ModelFactory {
  create(provider: AiProvider, model: string, apiKey: string): Exclude<LanguageModel, string> {
    switch (provider) {
      case 'anthropic':
        return createAnthropic({ apiKey })(model);
      case 'openai':
        return createOpenAI({ apiKey })(model);
      case 'google':
        return createGoogleGenerativeAI({ apiKey })(model);
    }
  }
}

/** Suggested models per provider, for the form; any model id the provider knows works. */
export const SUGGESTED_MODELS: Record<AiProvider, string[]> = {
  anthropic: ['claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-opus-5-5'],
  openai: ['gpt-5', 'gpt-5-mini'],
  google: ['gemini-2.5-pro', 'gemini-2.5-flash'],
};
