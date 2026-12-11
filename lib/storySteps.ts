/** AI/lib/storySteps.ts — separatore narrativo comune a CT e stanze/gruppi.
 * Una riga tra contributi; i capoversi interni dell'autore sono conservati.
 */
export function joinStorySteps(parts:readonly string[]):string{
 return parts.map(part=>part.trim()).filter(Boolean).join('\n');
}
