import React, { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import Mark from '@/components/Mark';
import LegalDocsModal from '@/components/LegalDocsModal';
import api from '@/services/api';
import useAuthStore from '@/store/useAuthStore';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default function RegisterPage() {
  const navigate = useNavigate();
  const [form, setForm] = useState({ unvan: '', fullName: '', email: '', password: '', confirmPassword: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [legalOpen, setLegalOpen] = useState(false);
  const [selfRegisterDisabled, setSelfRegisterDisabled] = useState(false);

  useEffect(() => {
    let alive = true;
    api.get('/users/register-status', { silent403: true })
      .then((res) => {
        if (alive && res?.data?.enabled === false) setSelfRegisterDisabled(true);
      })
      .catch(() => null);
    return () => { alive = false; };
  }, []);

  const update = (key) => (e) => {
    setForm((prev) => ({ ...prev, [key]: e.target.value }));
    if (error) setError('');
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    const trimmedUnvan = form.unvan.trim();
    const trimmedName = form.fullName.trim();
    const trimmedEmail = form.email.trim();

    if (trimmedUnvan.length < 2) { setError('Kurum ünvanı en az 2 karakter olmalıdır.'); return; }
    if (trimmedName.length < 3) { setError('Ad soyad en az 3 karakter olmalıdır.'); return; }
    if (!EMAIL_PATTERN.test(trimmedEmail)) { setError('Geçerli bir kurumsal e-posta adresi girin.'); return; }
    if (form.password.length < 6) { setError('Parola en az 6 karakter olmalıdır.'); return; }
    if (form.password !== form.confirmPassword) { setError('Parola ve tekrarı eşleşmiyor.'); return; }

    setBusy(true);
    setError('');
    try {
      await useAuthStore.getState().register({
        unvan: trimmedUnvan,
        ad_soyad: trimmedName,
        email: trimmedEmail,
        sifre: form.password,
      });
      toast.success('Organizasyon oluşturuldu · oturum açılıyor…');
      navigate('/app', { replace: true });
    } catch (err) {
      if (err?.response?.status === 403 && err?.response?.data?.code === 'SELF_REGISTRATION_DISABLED') {
        setSelfRegisterDisabled(true);
        setBusy(false);
        return;
      }
      const message = err?.response?.data?.message || err?.response?.data?.error || 'Kayıt tamamlanamadı. Lütfen bilgileri kontrol edin.';
      setError(message);
      toast.error(message);
      setBusy(false);
    }
  };

  if (selfRegisterDisabled) {
    return (
      <main className="v3-sys">
        <section className="v3-card" data-testid="register-disabled-card">
          <header className="v3-cap">
            <Link to="/" className="v3-brand">
              <Mark size={18} />
              <span className="v3-brand__word">TRUSS</span>
            </Link>
            <span className="v3-badge">KURUMSAL · YETKİLİ KURULUM</span>
          </header>

          <div>
            <h1 className="v3-title">Yetkili Kurumsal Kurulum</h1>
            <p className="v3-serif">Yeni kurumsal organizasyon çalışma alanları TRUSS kurulum süreciyle açılmaktadır.</p>
          </div>

          <p className="v3-copy">
            Kurumunuza özel izole Sistem Yöneticisi çalışma alanı, filo veri aktarımı ve canlı demo başvurusu için vitrin iletişim formunu kullanabilir veya mevcut hesabınızla giriş yapabilirsiniz.
          </p>

          <div className="v3-actions">
            <Link to="/" className="v3-btn v3-btn--sodium">
              VİTRİN İLETİŞİM &amp; DEMO BAŞVURUSU →
            </Link>
            <Link to="/login" className="v3-btn">
              ← SİSTEME GİRİŞ
            </Link>
          </div>

          <footer className="v3-foot">
            <button type="button" className="v3-link bg-transparent border-0 p-0 cursor-pointer" onClick={() => setLegalOpen(true)}>
              6698 KVKK Aydınlatma Metni
            </button>
            <Link to="/" className="v3-link">
              Vitrine Dön
            </Link>
          </footer>
        </section>
        <LegalDocsModal open={legalOpen} onOpenChange={setLegalOpen} />
      </main>
    );
  }

  return (
    <main className="v3-sys">
      <form className="v3-card" onSubmit={handleSubmit} noValidate>
        <header className="v3-cap">
          <Link to="/" className="v3-brand">
            <Mark size={18} />
            <span className="v3-brand__word">TRUSS</span>
          </Link>
          <span className="v3-badge">KURUMSAL · YENİ ORGANİZASYON</span>
        </header>

        <div>
          <h1 className="v3-title">Organizasyon Başlat</h1>
          <p className="v3-serif">Yeni kayıt kurumunuza ait izole bir Sistem Yöneticisi çalışma alanı oluşturur.</p>
        </div>

        {error && (
          <p className="v3-err" role="alert">
            {error}
          </p>
        )}

        <label className="v3-field">
          <span className="v3-field__label">Kurum Ünvanı</span>
          <input type="text" name="unvan" autoComplete="organization" placeholder="Demir Lojistik ve Saha A.Ş." value={form.unvan} onChange={update('unvan')} disabled={busy} required />
        </label>

        <label className="v3-field">
          <span className="v3-field__label">Ad Soyad</span>
          <input type="text" autoComplete="name" placeholder="Ahmet Yılmaz" value={form.fullName} onChange={update('fullName')} disabled={busy} required />
        </label>

        <label className="v3-field">
          <span className="v3-field__label">Kurumsal E-Posta</span>
          <input type="email" autoComplete="email" placeholder="ad.soyad@firma.com.tr" value={form.email} onChange={update('email')} disabled={busy} required />
        </label>

        <label className="v3-field">
          <span className="v3-field__label">Parola (en az 6 karakter)</span>
          <input type="password" autoComplete="new-password" placeholder="••••••••••" value={form.password} onChange={update('password')} disabled={busy} required />
        </label>

        <label className="v3-field">
          <span className="v3-field__label">Parola (Tekrar)</span>
          <input type="password" autoComplete="new-password" placeholder="••••••••••" value={form.confirmPassword} onChange={update('confirmPassword')} disabled={busy} required />
        </label>

        <div className="v3-actions">
          <Link to="/login" className="v3-btn">
            ← GİRİŞ EKRANI
          </Link>
          <button type="submit" className="v3-btn v3-btn--sodium" disabled={busy}>
            {busy ? 'OLUŞTURULUYOR…' : 'ORGANİZASYONU OLUŞTUR →'}
          </button>
        </div>

        <footer className="v3-foot">
          <button type="button" className="v3-link bg-transparent border-0 p-0 cursor-pointer" onClick={() => setLegalOpen(true)}>
            6698 KVKK Aydınlatma Metni
          </button>
          <Link to="/" className="v3-link">
            Vitrine Dön
          </Link>
        </footer>
      </form>
      <LegalDocsModal open={legalOpen} onOpenChange={setLegalOpen} />
    </main>
  );
}
