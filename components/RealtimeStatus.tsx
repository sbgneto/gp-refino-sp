import React from 'react';
import { Wifi, WifiOff, Loader2, AlertTriangle } from 'lucide-react';

interface RealtimeStatusProps {
  status: 'CONNECTED' | 'CONNECTING' | 'ERROR';
  onClick?: () => void;
}

export const RealtimeStatus: React.FC<RealtimeStatusProps> = ({ status, onClick }) => {
  const getStatusConfig = () => {
    switch (status) {
      case 'CONNECTED':
        return {
          icon: Wifi,
          text: 'Conectado',
          color: 'text-green-600',
          bgColor: 'bg-green-100',
          title: 'Realtime conectado - atualizações em tempo real ativas'
        };
      case 'CONNECTING':
        return {
          icon: Loader2,
          text: 'Conectando...',
          color: 'text-yellow-600',
          bgColor: 'bg-yellow-100',
          title: 'Tentando conectar ao realtime...',
          animate: true
        };
      case 'ERROR':
        return {
          icon: WifiOff,
          text: 'Desconectado',
          color: 'text-red-600',
          bgColor: 'bg-red-100',
          title: 'Erro na conexão realtime - clique para diagnosticar'
        };
    }
  };

  const config = getStatusConfig();
  const Icon = config.icon;

  return (
    <div
      className={`flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-medium cursor-pointer transition-all hover:opacity-80 ${config.color} ${config.bgColor}`}
      title={config.title}
      onClick={onClick}
    >
      <Icon 
        size={14} 
        className={config.animate ? 'animate-spin' : ''} 
      />
      <span className="hidden sm:inline">{config.text}</span>
    </div>
  );
};

export default RealtimeStatus;