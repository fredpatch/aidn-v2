import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { RoleSelector } from './RoleSelector';
function Roles() {
  const [roles, setRoles] = useState<string[]>([]);
  return (
    <>
      <RoleSelector
        roles={roles}
        onToggle={(role) =>
          setRoles((r) => (r.includes(role) ? r.filter((v) => v !== role) : [...r, role]))
        }
      />
      <output>{roles.join(',')}</output>
    </>
  );
}
describe('legal role assignment UI', () => {
  it('allows selecting and deselecting Assistante DJ under its French label', () => {
    render(<Roles />);
    fireEvent.click(screen.getByRole('button', { name: 'Assistante DJ' }));
    expect(screen.getByRole('status')).toHaveTextContent('assistant_dj');
    fireEvent.click(screen.getByRole('button', { name: 'Assistante DJ' }));
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });
});
