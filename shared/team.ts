export const roles = ['viewer', 'contributor', 'reviewer'] as const;
export type Role = typeof roles[number];
export type TeamSession = {
  handle: string;
  admin: boolean;
  projects: { slug: string; role: Role }[];
};
