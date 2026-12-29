import { useMutation, useQueryClient } from '@tanstack/react-query';
import { apiErrorMessage } from '../../../../lib/axios';
import { cancelPhaseClosure } from '../../../../lib/api/phase-closure.api';
import { confirmExternalCompletion, revokeExternalCompletion, type ExternalCompletionCommand } from '../../../../lib/api/site-inspection.api';
import { queryKeys } from '../../../../lib/react-query/queryKeys';

/** M6-EXT-05 - administrative commands of an external M6. The server
 *  revalidates each one; on success the bundle and the closure courrier are
 *  read again (React Query stays the only state). */
export function useExternalM6Actions(requestId: string | undefined, phaseId: number) {
  const queryClient = useQueryClient();
  const refresh = () => Promise.all([
    queryClient.invalidateQueries({ queryKey: requestId ? queryKeys.siteInspection.bundle(requestId) : queryKeys.siteInspection.all }),
    queryClient.invalidateQueries({ queryKey: queryKeys.phaseClosure.byPhase(phaseId) }),
    queryClient.invalidateQueries({ queryKey: queryKeys.requests.all }),
    queryClient.invalidateQueries({ queryKey: queryKeys.phases.all }),
    queryClient.invalidateQueries({ queryKey: queryKeys.courrierTasks.all }),
  ]);

  const confirm = useMutation({ mutationFn: (command: ExternalCompletionCommand) => confirmExternalCompletion(phaseId, command), onSuccess: refresh });
  const revoke = useMutation({
    mutationFn: (command: { reason: string; expectedConfirmationId: number }) => revokeExternalCompletion(phaseId, command),
    onSuccess: refresh,
  });
  const cancel = useMutation({ mutationFn: (input: { closureId: number; reason: string }) => cancelPhaseClosure(input.closureId, input.reason), onSuccess: refresh });

  async function run(promise: Promise<unknown>, fallback: string): Promise<string | null> {
    try {
      await promise;
      return null;
    } catch (error) {
      return apiErrorMessage(error, fallback);
    }
  }

  return {
    busy: confirm.isPending || revoke.isPending || cancel.isPending,
    /** Each resolves to null on success, or the French error to show. */
    confirm: (command: ExternalCompletionCommand) => run(confirm.mutateAsync(command), 'Impossible de confirmer la fin du traitement.'),
    revoke: (reason: string, expectedConfirmationId: number) => run(revoke.mutateAsync({ reason, expectedConfirmationId }), 'Impossible de révoquer la confirmation.'),
    cancelClosure: (closureId: number, reason: string) => run(cancel.mutateAsync({ closureId, reason }), 'Impossible d’annuler le courrier de clôture.'),
  };
}
