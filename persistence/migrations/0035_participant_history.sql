-- A traveler can be addressed from any place. Avoid walking every unrelated
-- event in the world on a return visit. No speech or model text in the index.
CREATE INDEX idx_speech_traveler ON world_mutations(world_seed, actor_identity, id DESC)
    WHERE mutation_type = 'AGENT_VOICE';
CREATE INDEX idx_speech_place ON world_mutations(world_seed, actor_identity, node_name, id DESC)
    WHERE mutation_type = 'PLAYER_SPEAK';

-- Journal credit shares the same owner lookup, independent of speech.
CREATE INDEX idx_participant_puzzle_credit ON world_mutations(world_seed, actor_identity, id DESC)
    WHERE mutation_type IN ('PUZZLE_SOLVED','CONSTELLATION_COMPLETE');
