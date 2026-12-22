import { getManageEditorText, type ManageConfirm, type ManageEditorDraft } from './manage-settings-model';
import { type TaxonomyKind, type TaxonomyScope } from './taxonomy-policy';
import type { PreparedTaxonomy } from './store-types';

export type NativeTaxonomyRequest = PreparedTaxonomy['request'];
export type NativeTaxonomyResult = PreparedTaxonomy['result'];
export type NativePreparedTaxonomy = PreparedTaxonomy & { version: 1 | 2 };
export type NativeTaxonomyOptions = { kind: TaxonomyKind; name: string; expected: TaxonomyScope;
    draft: ManageEditorDraft; text: ReturnType<typeof getManageEditorText>; confirmation: ManageConfirm };
export type NativeTaxonomyPreparation = { kind: 'noop'; result: NativeTaxonomyResult }
    | { kind: 'prepared'; prepared: NativePreparedTaxonomy };

