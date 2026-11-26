
import React, { useState } from 'react';
import { Lock, User, Mail, UserPlus, ArrowLeft, CheckCircle, Send, Loader2, WifiOff } from 'lucide-react';
import { User as UserType, UserRole } from '../types';
import { supabase } from '../supabase';
import { getAppPasswordError, PASSWORD_HINT, isCorporateEmail, CORPORATE_EMAIL_MSG } from '../utils/authValidation';

interface LoginViewProps {
    onLogin: (username: string, pass: string) => Promise<void>;
    onRegister: (newUser: Partial<UserType>) => Promise<void>;
    initialMode?: 'LOGIN' | 'REGISTER';
}

type AuthMode = 'LOGIN' | 'REGISTER' | 'FORGOT';

/**
 * Detecta falha de CONEXÃO (ex.: "Failed to fetch") — quando a requisição nem
 * chega ao servidor, normalmente por bloqueio de rede corporativa. É diferente
 * de senha errada, que volta com mensagem do servidor ("Invalid login...").
 */
const isConnectionError = (err: any): boolean => {
    const msg = (err?.message || '').toLowerCase();
    return (
        err?.name === 'AuthRetryableFetchError' ||
        msg.includes('failed to fetch') ||
        msg.includes('load failed') ||
        msg.includes('networkerror') ||
        msg.includes('network request failed')
    );
};

/**
 * Componente de visualização de Login.
 * Gerencia os formulários de login, registro e recuperação de senha.
 */
const LoginView: React.FC<LoginViewProps> = ({ onLogin, onRegister, initialMode = 'LOGIN' }) => {
    const [mode, setMode] = useState<AuthMode>(initialMode);
    const [isLoading, setIsLoading] = useState(false);

    // Estados do Formulário
    const [username, setUsername] = useState(''); // Usado como EMAIL para Supabase geralmente, mas mantendo o nome da variável
    const [password, setPassword] = useState('');
    const [name, setName] = useState('');
    const [confirmPassword, setConfirmPassword] = useState('');
    const [email, setEmail] = useState(''); // Para esqueci minha senha

    const [error, setError] = useState('');
    const [successMsg, setSuccessMsg] = useState('');
    const [connectionBlocked, setConnectionBlocked] = useState(false);

    const resetForm = () => {
        setUsername('');
        setPassword('');
        setName('');
        setConfirmPassword('');
        setEmail('');
        setError('');
        setSuccessMsg('');
        setConnectionBlocked(false);
    };

    const handleModeChange = (newMode: AuthMode) => {
        resetForm();
        setMode(newMode);
    };

    const handleLoginSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!username || !password) {
            setError('Preencha todos os campos.');
            return;
        }
        setIsLoading(true);
        setError('');
        setConnectionBlocked(false);
        try {
            await onLogin(username, password);
        } catch (err: any) {
            if (isConnectionError(err)) {
                // Conexão bloqueada (rede corporativa): mostra o aviso explicativo
                // em vez da mensagem técnica "Failed to fetch".
                setConnectionBlocked(true);
            } else {
                setError(err.message || 'Falha no login.');
            }
        } finally {
            setIsLoading(false);
        }
    };

    const handleRegisterSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!username || !password || !name || !confirmPassword) {
            setError('Todos os campos são obrigatórios.');
            return;
        }
        if (isCorporateEmail(username)) {
            setError(CORPORATE_EMAIL_MSG);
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
            await onRegister({
                username, // No contexto do Supabase, passando Email aqui
                password,
                name
                // Função removida aqui, pois agora é por setor
            });
            setSuccessMsg('Conta criada! Verifique seu e-mail para confirmar (se necessário) ou faça login.');
            setTimeout(() => handleModeChange('LOGIN'), 3000);
        } catch (err: any) {
            setError(err.message || 'Falha no cadastro.');
        } finally {
            setIsLoading(false);
        }
    };

    const handleForgotSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!email) {
            setError('Informe seu e-mail.');
            return;
        }

        setIsLoading(true);
        setError('');
        setSuccessMsg('');

        try {
            const { error } = await supabase.auth.resetPasswordForEmail(email, {
                redirectTo: `${window.location.origin}/reset`,
            });

            if (error) throw error;

            setSuccessMsg('Se o e-mail existir, um link foi enviado.');
        } catch (err: any) {
            setError(err.message || 'Falha ao processar solicitação.');
        } finally {
            setIsLoading(false);
        }
    };

    // Definição de estilos baseados no modo
    const getThemeColors = () => {
        switch (mode) {
            case 'LOGIN':
                return {
                    wrapper: 'from-[#007f3f] to-[#007f3f]/80',
                    shadow: 'shadow-[#007f3f]/20',
                    button: 'bg-[#007f3f] hover:bg-[#007339] shadow-[#007f3f]/20'
                };
            case 'REGISTER':
                return {
                    wrapper: 'from-[#007f3f] to-[#ffc632]',
                    shadow: 'shadow-[#ffc632]/20',
                    button: 'bg-gradient-to-r from-[#007f3f] to-[#ffc632] hover:from-[#007339] hover:to-[#eeb82c] shadow-[#ffc632]/20'
                };
            case 'FORGOT':
                return {
                    wrapper: 'from-[#ffc632] to-[#ffc632]/80',
                    shadow: 'shadow-[#ffc632]/20',
                    button: 'bg-[#ffc632] hover:bg-[#eeb82c] text-slate-900 shadow-[#ffc632]/20'
                };
        }
    };

    const theme = getThemeColors();

    return (
        <div
            className="min-h-screen flex items-center justify-center p-4 bg-slate-50"
        >
            <style>{`
                input:-webkit-autofill,
                input:-webkit-autofill:hover, 
                input:-webkit-autofill:focus, 
                input:-webkit-autofill:active {
                    -webkit-box-shadow: 0 0 0 30px white inset !important;
                    -webkit-text-fill-color: #0f172a !important;
                    transition: background-color 5000s ease-in-out 0s;
                }
            `}</style>
            <div className="bg-white p-8 rounded-xl shadow-xl w-full max-w-sm border border-slate-200 relative overflow-hidden">

                {/* Gráfico do Cabeçalho */}
                <div className="flex justify-center mb-6">
                    <div className={`w-16 h-16 rounded-full flex items-center justify-center text-white transition-all duration-500 shadow-lg ${theme.shadow} bg-gradient-to-br ${theme.wrapper}`}>
                        {mode === 'LOGIN' && <Lock size={32} />}
                        {mode === 'REGISTER' && <UserPlus size={32} />}
                        {mode === 'FORGOT' && <Mail size={32} />}
                    </div>
                </div>

                <h2 className="text-2xl font-bold text-center text-slate-800 mb-2">
                    {mode === 'LOGIN' && 'Login'}
                    {mode === 'REGISTER' && 'Nova Conta'}
                    {mode === 'FORGOT' && 'Recuperar Senha'}
                </h2>
                <p className="text-center text-slate-600 text-sm mb-6">
                    {mode === 'LOGIN' && 'GP Refino - Gestão de Turnos'}
                    {mode === 'REGISTER' && 'Crie sua conta para acessar o sistema.'}
                    {mode === 'FORGOT' && 'Informe seu e-mail cadastrado.'}
                </p>

                {/* FORMULÁRIO DE LOGIN */}
                {mode === 'LOGIN' && (
                    <form onSubmit={handleLoginSubmit} className="flex flex-col gap-4 animate-in fade-in slide-in-from-right-4 duration-300">
                        <div>
                            <label className="block text-xs font-bold text-slate-600 mb-1 uppercase">E-mail</label>
                            <div className="relative">
                                <User size={18} className="absolute left-3 top-2.5 text-slate-400" />
                                <input
                                    type="email"
                                    autoComplete="username"
                                    className="w-full pl-10 p-2 border border-slate-200 rounded bg-white text-slate-900 placeholder-slate-400 focus:ring-2 focus:ring-[#007f3f] focus:border-[#007f3f] outline-none transition-all"
                                    placeholder="seu@email.com"
                                    value={username}
                                    maxLength={100}
                                    onChange={e => setUsername(e.target.value)}
                                />
                            </div>
                        </div>
                        <div>
                            <label className="block text-xs font-bold text-slate-600 mb-1 uppercase">Senha</label>
                            <div className="relative">
                                <Lock size={18} className="absolute left-3 top-2.5 text-slate-400" />
                                <input
                                    type="password"
                                    autoComplete="current-password"
                                    className="w-full pl-10 p-2 border border-slate-200 rounded bg-white text-slate-900 placeholder-slate-400 focus:ring-2 focus:ring-[#007f3f] focus:border-[#007f3f] outline-none transition-all"
                                    placeholder="••••••"
                                    value={password}
                                    maxLength={50}
                                    onChange={e => setPassword(e.target.value)}
                                />
                            </div>
                        </div>

                        {connectionBlocked && (
                            <div className="text-left text-xs bg-amber-50 text-amber-900 p-3 rounded border border-amber-300 animate-in fade-in duration-300">
                                <div className="flex items-center gap-2 font-bold text-amber-800 mb-1">
                                    <WifiOff size={16} />
                                    Sem conexão com o servidor
                                </div>
                                <p className="mb-2 leading-relaxed">
                                    O acesso ao servidor do aplicativo está <strong>bloqueado pela rede corporativa</strong>.
                                    Não é erro de senha — a conexão não chega ao servidor.
                                </p>
                                <p className="mb-1 font-bold">Como acessar agora:</p>
                                <ul className="list-disc pl-4 space-y-0.5 mb-2">
                                    <li>Use <strong>dados móveis (4G/5G)</strong> ou uma rede fora da corporativa.</li>
                                    <li>Pelo celular, desligue o Wi-Fi da empresa e tente novamente.</li>
                                </ul>
                                <p className="text-amber-700">
                                    A liberação do acesso já foi solicitada à TIC. Enquanto isso, o aplicativo
                                    funciona normalmente fora da rede da empresa.
                                </p>
                            </div>
                        )}

                        {error && <div className="text-red-400 text-xs font-bold text-center bg-red-900/20 p-2 rounded border border-red-500/30">{error}</div>}

                        <button type="submit" disabled={isLoading} className={`text-white font-bold py-2 rounded transition-all mt-2 shadow-lg flex justify-center items-center ${theme.button}`}>
                            {isLoading ? <Loader2 className="animate-spin" size={20} /> : 'Entrar'}
                        </button>

                        <div className="flex justify-between mt-4 text-xs text-slate-500">
                            <button type="button" onClick={() => handleModeChange('FORGOT')} className="hover:text-[#007f3f] hover:underline transition-colors">Esqueceu a senha?</button>
                            <button type="button" onClick={() => handleModeChange('REGISTER')} className="hover:text-[#007f3f] hover:underline font-bold transition-colors">Criar conta</button>
                        </div>
                    </form>
                )}

                {/* FORMULÁRIO DE REGISTRO */}
                {mode === 'REGISTER' && (
                    <form onSubmit={handleRegisterSubmit} className="flex flex-col gap-3 animate-in fade-in slide-in-from-right-4 duration-300">
                        <div>
                            <label className="block text-xs font-bold text-slate-600 mb-1 uppercase">Nome de exibição</label>
                            <input
                                type="text"
                                autoComplete="name"
                                className="w-full p-2 border border-slate-200 rounded bg-white text-slate-900 placeholder-slate-400 focus:ring-2 focus:ring-[#007f3f] focus:border-[#007f3f] outline-none text-sm transition-all"
                                value={name}
                                maxLength={30}
                                placeholder="Como você é conhecido(a)"
                                onChange={e => setName(e.target.value)}
                            />
                            <p className="text-[11px] text-slate-500 mt-1">Use o nome pelo qual você é identificado no setor.</p>
                        </div>
                        <div>
                            <label className="block text-xs font-bold text-slate-600 mb-1 uppercase">E-mail</label>
                            <input
                                type="email"
                                autoComplete="username"
                                className="w-full p-2 border border-slate-200 rounded bg-white text-slate-900 placeholder-slate-400 focus:ring-2 focus:ring-[#007f3f] focus:border-[#007f3f] outline-none text-sm transition-all"
                                value={username}
                                onChange={e => setUsername(e.target.value)}
                            />
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                            <div>
                                <label className="block text-xs font-bold text-slate-600 mb-1 uppercase">Senha</label>
                                <input
                                    type="password"
                                    autoComplete="new-password"
                                    className="w-full p-2 border border-slate-200 rounded bg-white text-slate-900 placeholder-slate-400 focus:ring-2 focus:ring-[#007f3f] focus:border-[#007f3f] outline-none text-sm transition-all"
                                    value={password}
                                    maxLength={50}
                                    placeholder="6 a 8 caracteres"
                                    onChange={e => setPassword(e.target.value)}
                                />
                            </div>
                            <div>
                                <label className="block text-xs font-bold text-slate-600 mb-1 uppercase">Confirmar</label>
                                <input
                                    type="password"
                                    autoComplete="new-password"
                                    className="w-full p-2 border border-slate-200 rounded bg-white text-slate-900 placeholder-slate-400 focus:ring-2 focus:ring-[#007f3f] focus:border-[#007f3f] outline-none text-sm transition-all"
                                    value={confirmPassword}
                                    maxLength={50}
                                    placeholder="repita a senha"
                                    onChange={e => setConfirmPassword(e.target.value)}
                                />
                            </div>
                        </div>
                        <p className="text-[11px] text-slate-500 -mt-1">Senha: {PASSWORD_HINT}</p>

                        {error && <div className="text-red-400 text-xs font-bold text-center bg-red-900/20 p-2 rounded border border-red-500/30">{error}</div>}

                        <button type="submit" disabled={isLoading} className={`text-white font-bold py-2 rounded transition-all mt-2 shadow-lg flex justify-center items-center gap-2 ${theme.button}`}>
                            {isLoading ? <Loader2 className="animate-spin" size={20} /> : <><CheckCircle size={16} /> Cadastrar</>}
                        </button>

                        <button type="button" onClick={() => handleModeChange('LOGIN')} className="text-slate-500 text-xs hover:text-[#007f3f] mt-2 flex items-center justify-center gap-1 transition-colors">
                            <ArrowLeft size={12} /> Voltar para Login
                        </button>
                    </form>
                )}

                {/* FORMULÁRIO DE ESQUECI MINHA SENHA */}
                {mode === 'FORGOT' && (
                    <form onSubmit={handleForgotSubmit} className="flex flex-col gap-4 animate-in fade-in slide-in-from-right-4 duration-300">
                        <div>
                            <label className="block text-xs font-bold text-slate-600 mb-1 uppercase">E-mail cadastrado</label>
                            <div className="relative">
                                <Mail size={18} className="absolute left-3 top-2.5 text-slate-400" />
                                <input
                                    type="email"
                                    autoComplete="email"
                                    className="w-full pl-10 p-2 border border-slate-200 rounded bg-white text-slate-900 placeholder-slate-400 focus:ring-2 focus:ring-[#ffc632] focus:border-[#ffc632] outline-none transition-all"
                                    placeholder="seu@email.com"
                                    value={email}
                                    onChange={e => setEmail(e.target.value)}
                                />
                            </div>
                        </div>

                        {error && <div className="text-red-600 text-xs font-bold text-center bg-red-50 p-2 rounded border border-red-200">{error}</div>}
                        {successMsg && <div className="text-emerald-600 text-xs font-bold text-center bg-emerald-50 p-2 rounded border border-emerald-200">{successMsg}</div>}

                        <button type="submit" className={`font-bold py-2 rounded transition-all mt-2 shadow-lg flex justify-center items-center gap-2 ${theme.button}`}>
                            <Send size={16} /> Enviar Link
                        </button>

                        <button type="button" onClick={() => handleModeChange('LOGIN')} className="text-slate-500 text-xs hover:text-[#007f3f] mt-2 flex items-center justify-center gap-1 transition-colors">
                            <ArrowLeft size={12} /> Voltar para Login
                        </button>
                    </form>
                )}
            </div>
        </div>
    );
};

export default LoginView;