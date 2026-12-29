import type { DealStageKind } from '../database/schema.js';

/** The pipeline a new workspace starts with; 0031_sales.sql gave the same to those already here. */
export const DEFAULT_STAGES: { name: string; position: number; probability: number; kind: DealStageKind }[] = [
  { name: 'New', position: 1, probability: 10, kind: 'open' },
  { name: 'Qualified', position: 2, probability: 25, kind: 'open' },
  { name: 'Proposal', position: 3, probability: 50, kind: 'open' },
  { name: 'Negotiation', position: 4, probability: 75, kind: 'open' },
  { name: 'Won', position: 5, probability: 100, kind: 'won' },
  { name: 'Lost', position: 6, probability: 0, kind: 'lost' },
];
