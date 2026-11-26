import React from 'react';

interface EmployeeAvatarProps {
    /** Nome ou abreviação usada para gerar as iniciais. */
    name: string;
    className?: string;
    grayscale?: boolean;
    /**
     * @deprecated Fotos foram removidas (LGPD). Prop mantida por compatibilidade
     * com chamadas existentes, mas é ignorada — o avatar sempre exibe iniciais.
     */
    photoUrl?: string | null;
    /** @deprecated Ignorado (fotos removidas). */
    alwaysShow?: boolean;
}

/**
 * Avatar de empregado com iniciais em gradiente azul.
 *
 * As fotos de empregado foram removidas do sistema (minimização de dados/LGPD),
 * então este componente sempre exibe as iniciais.
 *
 * @param name      Nome ou abreviação usada para gerar as iniciais
 * @param className Classes CSS para o container (tamanho, forma, bordas, etc.)
 * @param grayscale Aplica filtro grayscale (ex: empregados aposentados)
 */
const EmployeeAvatar: React.FC<EmployeeAvatarProps> = ({
    name,
    className = '',
    grayscale = false,
}) => {
    const initials = (name || '?').substring(0, 2).toUpperCase();

    return (
        <div className={`overflow-hidden${grayscale ? ' grayscale' : ''}${className ? ` ${className}` : ''}`}>
            <div className="w-full h-full bg-gradient-to-br from-blue-500 to-blue-700 flex items-center justify-center text-white font-bold text-xs">
                {initials}
            </div>
        </div>
    );
};

export default EmployeeAvatar;
