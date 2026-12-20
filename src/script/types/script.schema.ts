import { z } from 'zod';

export const TURN_STYLES = [
  'warm',
  'cheerful',
  'excited',
  'sad',
  'frightened',
  'calm',
  'serious',
  'wry',
  'tender',
  'whispering',
  'dramatic',
  'documentary',
] as const;
export type TurnStyle = (typeof TURN_STYLES)[number];

export const TURN_PACES = ['slow', 'fast'] as const;
export type TurnPace = (typeof TURN_PACES)[number];

// Official Libra inline vocal tags. Several contain spaces.
export const VOCAL_TAGS = [
  '<laugh>',
  '<chuckle>',
  '<giggle>',
  '<snicker>',
  '<sigh>',
  '<gasp>',
  '<breath>',
  '<heavy breath>',
  '<exhales>',
  '<phew>',
  '<short pause>',
  '<long pause>',
  '<cough>',
  '<throat-clearing>',
  '<sneeze>',
  '<yawn>',
  '<sob>',
  '<cry>',
  '<whimper>',
  '<groan>',
  '<tsk>',
  '<shout>',
] as const;
export type VocalTag = (typeof VOCAL_TAGS)[number];

export const MIN_SCRIPT_TURNS = 5;

// src/script/types/script.schema.ts — these schemas are the definitions;
// all TypeScript types below are z.infer of the same objects.
export const turnDeliverySchema = z.strictObject({
  style: z.enum(TURN_STYLES),
  pace: z.enum(TURN_PACES).optional(),
});
export type TurnDelivery = z.infer<typeof turnDeliverySchema>;

export const scriptTurnSchema = z.strictObject({
  speaker: z.string().trim().min(1),
  text: z.string().trim().min(1),
  delivery: turnDeliverySchema,
});
export type ScriptTurn = z.infer<typeof scriptTurnSchema>;

const scriptIdentityShape = {
  slotId: z.string().min(1),
  storyIds: z.array(z.string().min(1)).min(1),
};

const acceptedTurnsSchema = z.array(scriptTurnSchema).min(MIN_SCRIPT_TURNS);

export const callInScriptSchema = z.strictObject({
  ...scriptIdentityShape,
  kind: z.literal('call_in'),
  outline: z.string().trim().min(1),
  turns: acceptedTurnsSchema,
});

export const newsScriptSchema = z.strictObject({
  ...scriptIdentityShape,
  kind: z.literal('news_roundup'),
  outline: z.null(),
  turns: acceptedTurnsSchema,
});

export const scriptSchema = z.discriminatedUnion('kind', [
  callInScriptSchema,
  newsScriptSchema,
]);
export type Script = z.infer<typeof scriptSchema>;

// Writer reply schemas, same file as the turn schemas. A reply contains only
// the content the writer owns; it is not an accepted script until validation
// supplies the request-derived identity and outcome.
export const writerScriptSchema = z.strictObject({
  turns: z.array(scriptTurnSchema).min(1),
});
export type WriterScriptReply = z.infer<typeof writerScriptSchema>;

export const writerOutlineSchema = z.strictObject({
  outline: z.string().trim().min(1),
});
export type WriterOutlineReply = z.infer<typeof writerOutlineSchema>;
