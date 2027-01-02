// Only a standalone per-output cost, never a balance or a range. The Mac
// accessibility script embeds this exact RegExp, Windows uses it directly.
export const flowPriceLabel = /^(?:\d{1,3}(?:[.,]\d{3})+|\d+)\s*(?:(?:AI\s*)?credits?|(?:cr[eé]ditos?|puntos?)(?:\s+de\s+IA)?|(?:[个個]\s*)?(?:AI\s*)?(?:积分|積分|点数|點數)|點)$/i;
