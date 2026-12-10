import type { Card } from './contracts.js';
import type { CompactQuery } from './compact-contracts.js';
import type { SearchQuery, SearchStateQuery } from './search-contracts.js';

export const versionDomains = ['body', 'pose', 'appearance', 'tag', 'cardTags', 'attachments', 'shape', 'stroke', 'image', 'video', 'connector', 'group', 'containment', 'frame', 'externalCandidateTitle'] as const;

export type VersionQuery = {
  type: 'version';
  projectId: string;
  domain: (typeof versionDomains)[number];
  id: string;
  versionId: string;
};
export type CardIdentity =
  | { availability: 'available'; card: Card }
  | { availability: 'deleted'; title?: string }
  | { availability: 'not_found' };
export type IdentityQuery = { type: 'card.identity'; projectId: string; id: string; deletedTitle?: true };
export type AssetQuery = { type:'asset'; projectId:string; id:string };
export type ReadQuery =
  | SearchStateQuery
  | SearchQuery
  | {type: 'asset.pdf-metadata'; projectId: string; id: string}
  | {type:'canvas.image-chips'; projectId:string; ids:string[]}
  | {type:'canvas.selection'; projectId:string; target:import('./canvas-context.js').CanvasTarget;includeMembers:boolean}
  | AssetQuery
  | CompactQuery
  | IdentityQuery
  | { type: 'history'; projectId: string }
  | { type: 'cut.state'; projectId: string; cutId: string }
  | { type: 'projects' }
  | { type: 'project'; projectId: string }
  | VersionQuery;
