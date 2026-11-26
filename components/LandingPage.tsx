import React, { useEffect, useState } from 'react';
import { ArrowRight } from 'lucide-react';

interface LandingPageProps {
    onLogin: () => void;
    onRegister: () => void;
}

/**
 * Landing Page — tela única de apresentação, sem rolagem.
 *
 * O layout é uma coluna flex de altura fixa (`h-[100dvh]`): o rodapé não
 * encolhe e o miolo ocupa o resto centralizando o conteúdo. É isso que mantém
 * tudo dentro da viewport sem depender de altura calculada — daí o
 * `overflow-hidden` no container ser seguro.
 *
 * `dvh` em vez de `vh` porque no mobile a barra de endereço do navegador
 * some e reaparece; com `vh` o conteúdo ficaria cortado atrás dela.
 */
const LandingPage: React.FC<LandingPageProps> = ({ onLogin, onRegister }) => {
    const [isVisible, setIsVisible] = useState(false);

    useEffect(() => {
        setIsVisible(true);
    }, []);

    return (
        <div className="h-[100dvh] w-full flex flex-col overflow-hidden bg-white text-slate-900 font-sans selection:bg-[#007f3f] selection:text-white">

            {/* --- EFEITOS DE FUNDO --- */}
            <div className="absolute inset-0 z-0 pointer-events-none overflow-hidden">
                <div className="absolute top-[-25%] left-[-15%] w-[60%] h-[60%] bg-[#007f3f]/[0.07] rounded-full blur-[120px]" />
                <div className="absolute bottom-[-25%] right-[-15%] w-[60%] h-[60%] bg-[#ffc632]/[0.07] rounded-full blur-[120px]" />
            </div>

            {/* --- CONTEÚDO CENTRAL --- */}
            <main className="relative z-10 flex-1 min-h-0 flex flex-col items-center justify-center text-center px-6">
                <div className={`transition-all duration-1000 ${isVisible ? 'translate-y-0 opacity-100' : 'translate-y-6 opacity-0'}`}>
                    <h1 className="text-4xl sm:text-5xl md:text-6xl lg:text-7xl font-bold tracking-tight leading-[1.1] mb-5 sm:mb-6">
                        O Futuro da <br />
                        {/* O gradiente repete a cor inicial no fim para o loop não ter emenda. */}
                        <span className="text-transparent bg-clip-text bg-gradient-to-r from-[#007f3f] via-[#ffc632] to-[#007f3f] animate-gradient-flow">
                            Gestão de Turnos
                        </span>
                    </h1>

                    <p className="text-base sm:text-lg text-slate-600 max-w-xl mx-auto mb-8 sm:mb-10 leading-relaxed">
                        Escalas, férias e performance da sua equipe em uma plataforma só.
                    </p>

                    <button
                        onClick={onLogin}
                        className="group relative px-8 py-3.5 sm:py-4 bg-[#007f3f] hover:bg-[#006633] text-white rounded-xl font-bold text-base sm:text-lg shadow-xl shadow-[#007f3f]/20 hover:shadow-[#007f3f]/40 hover:-translate-y-0.5 transition-all duration-300"
                    >
                        <span className="flex items-center justify-center gap-2">
                            Acessar Sistema
                            <ArrowRight size={20} className="group-hover:translate-x-0.5 transition-transform" />
                        </span>
                    </button>

                    <p className="mt-5 sm:mt-6 text-sm text-slate-500">
                        Não tem uma conta?{' '}
                        <button
                            onClick={onRegister}
                            className="font-semibold text-[#007f3f] hover:text-[#006633] hover:underline underline-offset-4 transition-colors"
                        >
                            Crie sua conta GP Refino
                        </button>
                    </p>
                </div>
            </main>

            {/* --- RODAPÉ --- */}
            <footer className="relative z-10 flex-shrink-0 px-6 py-5 text-center">
                <span className="text-xs text-slate-400">
                    &copy; {new Date().getFullYear()} GP Refino. Todos os direitos reservados.
                </span>
            </footer>
        </div>
    );
};

export default LandingPage;
