import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiErrorMessage } from '../../../../lib/axios';
import {
  fetchM7Deliverables,
  finalizeM7Deliverable,
  setM7Applicability,
  uploadM7Deliverable,
} from '../../../../lib/api/certificates.api';
import type {
  M7ApplicabilitySubject,
  M7DeliverableType,
  M7DeliverablesView,
} from '../../../../lib/api/certificates.types';
import { queryKeys } from '../../../../lib/react-query/queryKeys';
import { uploadFile } from '../../../../lib/uploads';

/** INSPECTION-V2H-H2C - the M7 « Approbation documentaire » view (DN / SU
 *  only: the API refuses everyone else, and the cards then render nothing).
 *  Each command answers with the refreshed view; the closure courrier state
 *  and the page bundle are refreshed with it. */
export function useM7Deliverables(requestId: string | undefined, enabled: boolean) {
  const queryClient = useQueryClient();
  const key = queryKeys.certificates.deliverables(requestId ?? '');
  const query = useQuery({
    queryKey: key,
    queryFn: () => fetchM7Deliverables(requestId!),
    enabled: !!requestId && enabled,
    retry: false,
  });

  async function applied(view: M7DeliverablesView) {
    queryClient.setQueryData(key, view);
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.phaseClosure.all }),
      queryClient.invalidateQueries({ queryKey: queryKeys.requests.all }),
    ]);
  }

  const applicability = useMutation({
    mutationFn: (input: { subject: M7ApplicabilitySubject; integratedInMpm: boolean; reason?: string }) =>
      setM7Applicability(requestId!, input.subject, {
        integratedInMpm: input.integratedInMpm,
        ...(input.integratedInMpm ? { reason: input.reason } : {}),
      }),
    onSuccess: applied,
  });
  const upload = useMutation({
    mutationFn: async (input: { type: M7DeliverableType; file: File }) => {
      const { uploadAssetId } = await uploadFile(input.file);
      return uploadM7Deliverable(requestId!, input.type, uploadAssetId);
    },
    onSuccess: applied,
  });
  const finalize = useMutation({
    mutationFn: (type: M7DeliverableType) => finalizeM7Deliverable(requestId!, type),
    onSuccess: applied,
  });

  /** null on success, or the French error to show. */
  async function run<T>(promise: Promise<T>, fallback: string): Promise<string | null> {
    try {
      await promise;
      return null;
    } catch (error) {
      return apiErrorMessage(error, fallback);
    }
  }

  return {
    view: query.data ?? null,
    loading: query.isLoading,
    failed: query.isError,
    busy: applicability.isPending || upload.isPending || finalize.isPending,
    setApplicability: (subject: M7ApplicabilitySubject, integratedInMpm: boolean, reason?: string) =>
      run(applicability.mutateAsync({ subject, integratedInMpm, reason }), 'Impossible d’enregistrer la décision.'),
    uploadDocument: (type: M7DeliverableType, file: File) =>
      run(upload.mutateAsync({ type, file }), 'Impossible de déposer le courrier.'),
    finalizeDocument: (type: M7DeliverableType) =>
      run(finalize.mutateAsync(type), 'Impossible de valider le courrier.'),
  };
}
