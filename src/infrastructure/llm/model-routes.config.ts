import { z } from 'zod';

export const MODEL_ROLE_NAMES = ['writer', 'reviewer', 'story_gate'] as const;
export type ModelRoleName = (typeof MODEL_ROLE_NAMES)[number];
export type ModelRouteKind = 'language' | 'decision';

const providerSchema = z.object({
  package: z.string().trim().min(1),
  create: z.string().trim().min(1),
  options: z.record(z.string(), z.unknown()).optional(),
  apiKeyEnvs: z.array(z.string().trim().min(1)).min(1).optional(),
});

const routeSchema = z.object({
  provider: z.string().trim().min(1),
  model: z.string().trim().min(1),
  capabilities: z.object({ vision: z.boolean().optional() }).optional(),
});

const roleSchema = (kind: ModelRouteKind) =>
  z.object({
    kind: z.literal(kind),
    routes: z.array(routeSchema).min(1),
  });

const modelRoutingSchema = z
  .object({
    models: z.object({
      providers: z.record(z.string(), providerSchema),
      roles: z.object({
        writer: roleSchema('language'),
        reviewer: roleSchema('language'),
        story_gate: roleSchema('decision'),
      }),
    }),
  })
  .superRefine((value, context) => {
    for (const role of MODEL_ROLE_NAMES) {
      value.models.roles[role].routes.forEach((route, index) => {
        if (!Object.hasOwn(value.models.providers, route.provider)) {
          context.addIssue({
            code: 'custom',
            message: `Unknown provider "${route.provider}" in role ${role} route ${index}`,
            path: ['models', 'roles', role, 'routes', index, 'provider'],
          });
        }
      });
    }
  });

export type ModelRoutingConfig = z.infer<typeof modelRoutingSchema>;

export function parseModelRoutingConfig(value: unknown): ModelRoutingConfig {
  return modelRoutingSchema.parse(value);
}
