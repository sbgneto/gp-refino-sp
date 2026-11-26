import React from 'react';
import { useNavigate } from 'react-router-dom';
import { BarChart3 } from 'lucide-react';

const UsageAnalyticsAdminCard: React.FC = () => {
    const navigate = useNavigate();

    return (
        <section className="bg-white rounded-xl border border-slate-200 shadow-sm p-5">
            <div className="flex items-center justify-between gap-4 flex-wrap">
                <div className="flex items-center gap-3">
                    <div className="bg-slate-100 text-slate-600 p-2 rounded-lg shrink-0">
                        <BarChart3 size={20} />
                    </div>
                    <div>
                        <h3 className="font-semibold text-slate-800">Uso do sistema</h3>
                        <p className="text-sm text-slate-500">
                            Telas mais usadas, horários de pico e atividade por usuário, em todos os setores.
                        </p>
                    </div>
                </div>

                <button
                    onClick={() => navigate('/admin/uso-do-sistema')}
                    className="px-3 py-2 text-sm font-bold text-white bg-[#007f3f] hover:bg-[#007339] rounded-lg transition-colors"
                >
                    Ver estatísticas
                </button>
            </div>
        </section>
    );
};

export default UsageAnalyticsAdminCard;
