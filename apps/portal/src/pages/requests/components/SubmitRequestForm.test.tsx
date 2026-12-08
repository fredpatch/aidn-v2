/** WORKSHOP-R1B - the new-request form offers exactly the four OMA dossier
 *  types under their canonical labels; the payload keeps the technical value. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { SubmitRequestForm } from './SubmitRequestForm';
import { submitMyRequest } from '../../../lib/api/requests.api';

vi.mock('../../../lib/api/requests.api', () => ({ submitMyRequest: vi.fn(async () => undefined) }));
vi.mock('../../../lib/uploads', () => ({ uploadFile: vi.fn(async () => ({ uploadAssetId: 42 })) }));
vi.mock('../../../lib/notify', () => ({ notify: { success: vi.fn(), error: vi.fn(), warning: vi.fn() } }));
vi.mock('../../../components/files/FileDropzone', () => ({
  FileDropzone: ({ onFileChange }: { onFileChange: (file: File) => void }) => (
    <button type="button" onClick={() => onFileChange(new File(['x'], 'demande.pdf', { type: 'application/pdf' }))}>
      Joindre
    </button>
  ),
}));

const CHOICES = [
  ['Certification d’un OMA', 'issuance'],
  ['Reconnaissance d’agrément', 'recognition'],
  ['Modification d’un agrément d’OMA', 'modification'],
  ['Renouvellement d’un agrément d’OMA', 'renewal'],
] as const;

describe('<SubmitRequestForm> WORKSHOP-R1B - dossier types', () => {
  beforeEach(() => vi.mocked(submitMyRequest).mockClear());

  it('shows exactly the four canonical choices, Certification d’un OMA by default', () => {
    render(<SubmitRequestForm onSubmitted={() => undefined} />);
    const select = screen.getByLabelText('Type de demande') as HTMLSelectElement;
    const options = within(select).getAllByRole('option') as HTMLOptionElement[];
    expect(options.map((option) => [option.textContent, option.value])).toEqual(CHOICES.map(([label, value]) => [label, value]));
    expect(select.value).toBe('issuance');
    expect(select.textContent).not.toMatch(/Délivrance|nouvel agrément|agrément existant/);
  });

  it.each(CHOICES)('« %s » is submitted as %s', async (label, value) => {
    const onSubmitted = vi.fn();
    render(<SubmitRequestForm onSubmitted={onSubmitted} />);
    const select = screen.getByLabelText('Type de demande');
    fireEvent.change(select, { target: { value } });
    expect((within(select).getByRole('option', { name: label }) as HTMLOptionElement).selected).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Joindre' }));
    fireEvent.click(screen.getByRole('button', { name: 'Soumettre ma demande' }));
    await waitFor(() => expect(onSubmitted).toHaveBeenCalled());
    expect(submitMyRequest).toHaveBeenCalledWith({ requestType: value, message: '', uploadAssetId: 42 });
  });
});
