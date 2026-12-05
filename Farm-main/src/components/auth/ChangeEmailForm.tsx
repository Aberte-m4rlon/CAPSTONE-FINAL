import { useEffect, useState } from 'react';
import { Mail } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { Button } from '../ui/Button';
import { FormField, Input } from '../ui/Input';
import { useToast } from '../ui/Toast';

interface ChangeEmailFormProps {
  currentEmail: string;
}

export function ChangeEmailForm({ currentEmail }: ChangeEmailFormProps) {
  const toast = useToast();
  const [email, setEmail] = useState(currentEmail);
  const [saving, setSaving] = useState(false);
  const [confirmationEmail, setConfirmationEmail] = useState('');

  useEffect(() => {
    setEmail(currentEmail);
    setConfirmationEmail('');
  }, [currentEmail]);

  const cleanEmail = email.trim().toLowerCase();
  const hasEmailChange = cleanEmail !== currentEmail.trim().toLowerCase();
  const alreadyRequested = confirmationEmail === cleanEmail;

  const handleSave = async () => {
    if (saving || !hasEmailChange || alreadyRequested) return;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      toast('Maglagay ng valid na Gmail o email address.', 'danger');
      return;
    }
    setSaving(true);
    try {
      const { error } = await supabase.auth.updateUser({ email: cleanEmail });
      if (error) throw new Error(error.message || 'Hindi napalitan ang Gmail.');

      setConfirmationEmail(cleanEmail);
      toast(`I-click ang confirmation link na ipinadala sa ${cleanEmail} para makumpleto ang pag-update.`, 'success');
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Hindi napalitan ang Gmail. Subukan muli.', 'danger');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="account-email-change" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div>
        <div className="settings-section-title" style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
          <Mail size={15} /> Gmail / Email sa Pag-login
        </div>
        <p className="settings-helper" style={{ margin: '4px 0 0' }}>
          Magpapadala kami ng confirmation link sa bagong address bago ito gamitin sa pag-login.
        </p>
      </div>

      <FormField label="Bagong Gmail / Email">
        <Input
          type="email"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          placeholder="pangalan@gmail.com"
          autoComplete="email"
          disabled={saving || alreadyRequested}
        />
      </FormField>

      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
        <Button
          variant="secondary"
          size="sm"
          onClick={handleSave}
          loading={saving}
          disabled={saving || !hasEmailChange || alreadyRequested}
          leftIcon={<Mail size={14} />}
        >
          {alreadyRequested ? 'Hintayin ang confirmation' : 'I-update ang Gmail'}
        </Button>
      </div>
    </div>
  );
}

