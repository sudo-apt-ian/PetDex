export interface PetDexMatch {
  breed: string;
  confidence: number;
}

export type Species = 'dog' | 'cat' | 'unknown';
export type Rarity = 'Common' | 'Uncommon' | 'Rare' | 'Legendary';

export interface PetDexResult {
  is_pet_detected: boolean;
  species: Species;
  primary_breed: string;
  local_name: string | null;
  coat_type: string | null;
  is_mixed_breed: boolean;
  is_pinoy_breed: boolean;
  confidence: number;
  rarity: Rarity;
  retake_tip: string | null;
  matches: PetDexMatch[];
  dex_entry: string;
  stats: { energy: number; friendliness: number; grooming: number; trainability: number };
  quick_care: string[];
  disclaimer: string;
}

export interface AnalyzeMeta {
  model: string;
  ms: number;
  attempts: number;
  disclaimer: string;
}

export interface AnalyzeResponse {
  ok: true;
  data: PetDexResult;
  meta: AnalyzeMeta;
}

export interface HistoryItem {
  ts: number;
  data: PetDexResult;
  meta: AnalyzeMeta;
}

export interface ServerInfo {
  ok: boolean;
  ollama: boolean;
  ollamaUrl: string;
  model: string;
  requestedModel: string;
  modelInstalled: boolean;
  models: string[];
}