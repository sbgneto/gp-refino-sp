
import React, { useState, useEffect, useRef } from 'react';
import { Lock, CheckCircle, Loader2, ArrowLeft, ShieldCheck } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { supabase } from '../supabase';
import { getAppPasswordError, PASSWORD_HINT } from '../utils/authValidation';

/**
 * Componente para redefinição de senha.
 * Acessado através do link enviado por e-mail.
 */
const ResetPasswordView: React.FC = () => {
    const [password, setPassword] = useState('');
    const [confirmPassword, setConfirmPassword] = useState('');
    const [isLoading, setIsLoading] = useState(false);
    const [error, setError] = useState('');
    const [success, setSuccess] = useState(false);
    const [sessionReady, setSessionReady] = useState(false);
    const navigate = useNavigate();

    // FLUXO NOVO (à prova de scanner de e-mail corporativo): o template do
    // e-mail aponta direto para /reset?token_hash=...&type=recovery, sem passar
    // pelo /verify do Supabase. O token só é consumido (verifyOtp) quando o
    // usuário envia a nova senha — um filtro que "clica" no link antes dele
    // apenas carrega esta página, sem queimar o token de uso único.
    const tokenHash = new URLSearchParams(window.location.search).get('token_hash');

    // O token de recuperação é de USO ÚNICO: depois que o verifyOtp cria a
    // sessão, retentativas do formulário (ex.: primeira falhou porque a senha
    // era igual à anterior) devem pular a verificação e ir direto ao updateUser.
    const tokenVerifiedRef = useRef(false);

    // FLUXO LEGADO: aguarda o evento PASSWORD_RECOVERY do Supabase, disparado
    // quando o cliente processa o token de redefinição contido no hash da URL.
    useEffect(() => {
        if (tokenHash) {
            // Com token_hash na URL o formulário fica liberado; a validação
            // acontece apenas no submit.
            setSessionReady(true);
            return;
        }

        // Verifica se já existe sessão ativa (ex.: recarregamento da página)
        supabase.auth.getSession().then(({ data }) => {
            if (data.session) setSessionReady(true);
        });

        const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
            if (event === 'PASSWORD_RECOVERY' && session) {
                setSessionReady(true);
                setError('');
            } else if (event === 'SIGNED_OUT') {
                setSessionReady(false);
            }
        });

        // Timeout: se após 10s o token ainda não foi processado, link está inválido/expirado
        const timeout = setTimeout(() => {
            setSessionReady(prev => {
                if (!prev) setError('Link inválido ou expirado. Solicite um novo link de redefinição de senha.');
                return prev;
            });
        }, 10000);

        return () => {
            subscription.unsubscribe();
            clearTimeout(timeout);
        };
    }, [tokenHash]);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();

        if (!password || !confirmPassword) {
            setError('Preencha todos os campos.');
            return;
        }

        const passwordError = getAppPasswordError(password);
        if (passwordError) {
            setError(passwordError);
            return;
        }

        if (password !== confirmPassword) {
            setError('As senhas não conferem.');
            return;
        }

        setIsLoading(true);
        setError('');

        try {
            // Fluxo novo: consome o token de recuperação agora, criando a sessão
            // necessária para o updateUser abaixo. Só na primeira tentativa —
            // se já há sessão desta recuperação, o token não pode ser reusado.
            if (tokenHash && !tokenVerifiedRef.current) {
                const { data: sessionData } = await supabase.auth.getSession();
                if (sessionData.session) {
                    tokenVerifiedRef.current = true;
                } else {
                    const { error: verifyError } = await supabase.auth.verifyOtp({
                        type: 'recovery',
                        token_hash: tokenHash
                    });
                    if (verifyError) {
                        throw new Error('Link inválido ou expirado. Solicite um novo link de redefinição de senha.');
                    }
                    tokenVerifiedRef.current = true;
                }
            }

            const { error } = await supabase.auth.updateUser({
                password: password
            });

            if (error) {
                if (/different from the old password/i.test(error.message)) {
                    throw new Error('A nova senha deve ser diferente da senha atual.');
                }
                throw error;
            }

            setSuccess(true);

            // Logout após reset para forçar novo login com a senha nova, 
            // ou redirecionar direto para dashboard já que o Supabase já logou o usuário.
            // O padrão mais seguro para fluxos legados é forçar login.
            await supabase.auth.signOut();

            setTimeout(() => {
                navigate('/');
            }, 3000);
        } catch (err: any) {
            setError(err.message || 'Erro ao atualizar a senha.');
        } finally {
            setIsLoading(false);
        }
    };

    return (
        <div
            className="min-h-screen flex items-center justify-center p-4 bg-slate-50"
        >
            <div className="bg-white p-8 rounded-xl shadow-xl w-full max-w-sm border border-slate-200 relative overflow-hidden">

                <div className="flex justify-center mb-6">
                    <div className="w-16 h-16 rounded-full flex items-center justify-center text-white transition-all duration-500 shadow-lg shadow-[#007f3f]/20 bg-[#007f3f]">
                        <Lock size={32} />
                    </div>
                </div>

                <h2 className="text-2xl font-bold text-center text-slate-800 mb-2">
                    Nova Senha
                </h2>
                <p className="text-center text-slate-600 text-sm mb-6">
                    Crie uma senha forte para sua conta.
                </p>

                {success ? (
                    <div className="text-center space-y-4 py-4 animate-in fade-in zoom-in duration-300">
                        <div className="flex justify-center">
                            <CheckCircle size={48} className="text-[#007f3f]" />
                        </div>
                        <h3 className="text-lg font-medium text-slate-900">Senha atualizada!</h3>
                        <p className="text-slate-600 text-sm">
                            Sua senha foi alterada com sucesso. Redirecionando para o login...
                        </p>
                    </div>
                ) : (
                    <form onSubmit={handleSubmit} className="flex flex-col gap-4">
                        <div>
                            <label className="block text-xs font-bold text-slate-600 mb-1 uppercase">Nova Senha</label>
                            <div className="relative">
                                <Lock size={18} className="absolute left-3 top-2.5 text-slate-400" />
                                <input
                                    type="password"
                                    className="w-full pl-10 p-2 border border-slate-200 rounded bg-white text-slate-900 placeholder-slate-400 focus:ring-2 focus:ring-[#007f3f] focus:border-[#007f3f] outline-none transition-all"
                                    placeholder="6 a 8 caracteres"
                                    value={password}
                                    maxLength={50}
                                    onChange={e => setPassword(e.target.value)}
                                />
                            </div>
                            <p className="text-[11px] text-slate-500 mt-1">{PASSWORD_HINT}</p>
                        </div>

                        <div>
                            <label className="block text-xs font-bold text-slate-600 mb-1 uppercase">Confirmar Senha</label>
                            <div className="relative">
                                <ShieldCheck size={18} className="absolute left-3 top-2.5 text-slate-400" />
                                <input
                                    type="password"
                                    className="w-full pl-10 p-2 border border-slate-200 rounded bg-white text-slate-900 placeholder-slate-400 focus:ring-2 focus:ring-[#007f3f] focus:border-[#007f3f] outline-none transition-all"
                                    placeholder="repita a senha"
                                    value={confirmPassword}
                                    maxLength={50}
                                    onChange={e => setConfirmPassword(e.target.value)}
                                />
                            </div>
                        </div>

                        {error && (
                            <div className="p-3 rounded bg-red-500/10 border border-red-500/50 text-red-500 text-xs font-medium animate-in fade-in slide-in-from-top-1">
                                {error}
                            </div>
                        )}

                        <button
                            type="submit"
                            disabled={isLoading || !sessionReady}
                            className="w-full py-2 px-4 rounded font-bold text-white bg-[#007f3f] hover:bg-[#007339] shadow-lg shadow-[#007f3f]/20 transition-all active:scale-95 flex items-center justify-center gap-2 mt-2 disabled:opacity-50"
                        >
                            {isLoading ? (
                                <Loader2 size={20} className="animate-spin" />
                            ) : !sessionReady ? (
                                <><Loader2 size={20} className="animate-spin" /> Verificando sessão...</>
                            ) : 'Atualizar Senha'}
                        </button>

                        <button
                            type="button"
                            onClick={() => navigate('/')}
                            className="flex items-center justify-center gap-1 text-xs text-slate-500 hover:text-[#007f3f] transition-colors mt-4"
                        >
                            <ArrowLeft size={14} />
                            Voltar para o Login
                        </button>
                    </form>
                )}
            </div>
        </div>
    );
};

export default ResetPasswordView;
