import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import Mark from '@/components/Mark';
import CorporateContactCard from '@/components/CorporateContactCard';
import api from '@/services/api';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function checkPasswordPolicy(pw) {
  if (typeof pw !== 'string' || pw.length < 8 || pw.length > 128) return 'Yeni parola 8 ile 128 karakter arasında olmalıdır.';
  if (!/[A-Z]/.test(pw) || !/[a-z]/.test(pw) || !/\d/.test(pw)) return 'Yeni parola en az 1 büyük harf, 1 küçük harf ve 1 rakam içermelidir.';
  return '';
}

export default function ForgotPasswordPage() {
  const navigate = useNavigate();
  const [step, setStep] = useState(1);
  const [email, setEmail] = useState('');
  const [otp, setOtp] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');

  const handleRequestCode = async (e) => {
    e.preventDefault();
    const cleanEmail = email.trim().toLowerCase();
    if (!EMAIL_RE.test(cleanEmail)) { setError('Geçerli bir kurumsal e-posta adresi girin.'); return; }
    setBusy(true);
    setError('');
    setInfo('');
    try {
      const { data } = await api.post('/users/forgot-password/request', { email: cleanEmail }, { silent403: true });
      setEmail(cleanEmail);
      setStep(2);
      setInfo(data?.message || 'Kayıtlı aktif hesabınız varsa 6 haneli doğrulama kodu e-posta adresinize iletildi.');
    } catch (err) {
      setError(err?.response?.data?.message || err?.response?.data?.error || 'Kod talebi işlenemedi. Lütfen tekrar deneyin.');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmReset = async (e) => {
    e.preventDefault();
    const cleanEmail = email.trim().toLowerCase();
    const cleanOtp = otp.replace(/\D/g, '').slice(0, 6);
    if (!EMAIL_RE.test(cleanEmail)) { setError('Geçerli bir kurumsal e-posta adresi girin.'); return; }
    if (cleanOtp.length !== 6) { setError('6 haneli doğrulama kodunu eksiksiz girin.'); return; }
    const pwErr = checkPasswordPolicy(password);
    if (pwErr) { setError(pwErr); return; }
    if (password !== confirmPassword) { setError('Yeni parola ve tekrarı eşleşmiyor.'); return; }

    setBusy(true);
    setError('');
    try {
      const { data } = await api.post('/users/forgot-password/confirm', { email: cleanEmail, otp: cleanOtp, yeni_sifre: password }, { silent403: true });
      toast.success(data?.message || 'Parolanız yenilendi.');
      navigate('/login', { replace: true });
    } catch (err) {
      setError(err?.response?.data?.message || err?.response?.data?.error || 'Doğrulama kodu geçersiz veya süresi dolmuş.');
      setBusy(false);
    }
  };

  return (
    <main className="v3-sys">
      <section className="v3-card">
        <header className="v3-cap">
          <Link to="/" className="v3-brand">
            <Mark size={18} />
            <span className="v3-brand__word">TRUSS</span>
          </Link>
          <span className="v3-badge">AUTH // PAROLA YENİLEME</span>
        </header>

        <div>
          <h1 className="v3-title">Tek Kullanımlık Kod ile Parola Yenileme</h1>
          <p className="v3-serif">
            6 haneli kriptografik doğrulama kodu ile parolanızı yenileyin; önceki açık oturumlar (<code>token_version++</code>) anında düşürülür.
          </p>
        </div>

        {error && <p className="v3-err" role="alert" data-testid="forgot-password-error">{error}</p>}
        {info && !error && <p className="v3-copy" role="status" data-testid="forgot-password-info">{info}</p>}

        {step === 1 ? (
          <form onSubmit={handleRequestCode} noValidate className="v3-stack" data-testid="forgot-step-request">
            <label className="v3-field">
              <span className="v3-field__label">kurumsal_eposta</span>
              <input type="email" autoComplete="email" placeholder="ad.soyad@firma.com.tr" value={email} onChange={(e) => { setEmail(e.target.value); if (error) setError(''); }} disabled={busy} data-testid="input-forgot-email" required />
            </label>
            <div className="v3-actions">
              <button type="button" className="v3-btn" disabled={busy} onClick={() => { setError(''); setStep(2); }}>KODUM VAR →</button>
              <button type="submit" className="v3-btn v3-btn--sodium" disabled={busy} data-testid="btn-forgot-request">
                {busy ? 'GÖNDERİLİYOR…' : '6 HANELİ KOD GÖNDER →'}
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleConfirmReset} noValidate className="v3-stack" data-testid="forgot-step-confirm">
            <label className="v3-field">
              <span className="v3-field__label">kurumsal_eposta</span>
              <input type="email" autoComplete="email" value={email} onChange={(e) => { setEmail(e.target.value); if (error) setError(''); }} disabled={busy} required />
            </label>
            <label className="v3-field">
              <span className="v3-field__label">dogrulama_kodu (6 hane · 15 dk geçerli)</span>
              <input type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="000000" value={otp} onChange={(e) => { setOtp(e.target.value.replace(/\D/g, '').slice(0, 6)); if (error) setError(''); }} disabled={busy} data-testid="input-forgot-otp" required />
            </label>
            <label className="v3-field">
              <span className="v3-field__label">yeni_parola (8+ krk · büyük/küçük harf + rakam)</span>
              <input type="password" autoComplete="new-password" placeholder="••••••••••" value={password} onChange={(e) => { setPassword(e.target.value); if (error) setError(''); }} disabled={busy} data-testid="input-forgot-new-password" required />
            </label>
            <label className="v3-field">
              <span className="v3-field__label">yeni_parola_tekrar</span>
              <input type="password" autoComplete="new-password" placeholder="••••••••••" value={confirmPassword} onChange={(e) => { setConfirmPassword(e.target.value); if (error) setError(''); }} disabled={busy} data-testid="input-forgot-confirm-password" required />
            </label>
            <div className="v3-actions">
              <button type="button" className="v3-btn" disabled={busy} onClick={() => { setError(''); setStep(1); }}>← E-POSTA ADIMINA DÖN</button>
              <button type="submit" className="v3-btn v3-btn--sodium" disabled={busy} data-testid="btn-forgot-confirm">
                {busy ? 'DOĞRULANIYOR…' : 'PAROLAYI YENİLE ↵'}
              </button>
            </div>
          </form>
        )}

        <CorporateContactCard />

        <div className="v3-actions">
          <Link to="/login" className="v3-btn v3-btn--sodium">← SİSTEME GİRİŞ (/login)</Link>
          <Link to="/kvkk" className="v3-btn">KVKK 6698 &amp; GÜVENLİK</Link>
        </div>
      </section>
    </main>
  );
}
