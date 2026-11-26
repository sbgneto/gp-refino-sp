import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

// O rótulo da versão vem de uma constante que só o build define.
vi.mock('../utils/appBuild', () => ({ APP_VERSION_LABEL: 'teste' }));

import SectorAppSelector from './SectorAppSelector';
import { UserRole, GeneralSettings, Sector } from '../types';
import { DEFAULT_GENERAL_SETTINGS } from '../data';

/**
 * Manutenção e Vazamentos saíram do app online (viraram o app offline do repositório `sbgneto/gp-manutencao`).
 * Entre o deploy e a migration que apaga as chaves, o `enabled_apps` do setor
 * ainda traz MANUTENCAO/VAZAMENTOS ligados — e mesmo assim não pode haver
 * cartão: ele levaria a uma tela que não existe mais.
 */
const setor = { id: 's1', name: 'DC', description: '', ownerId: 'u', creationRole: 'ADMIN' } as Sector;
const comAppsAntigos = {
    ...DEFAULT_GENERAL_SETTINGS,
    enabled_apps: { GP: true, CHECKLIST: true, AMOSTRAS: true, MANUTENCAO: true, VAZAMENTOS: true },
} as unknown as GeneralSettings;

describe('SectorAppSelector', () => {
    it('não mostra Manutenção nem Vazamentos, mesmo com as chaves antigas ligadas', () => {
        render(
            <SectorAppSelector
                sector={setor}
                userRole={UserRole.ADMIN}
                realUserRole={UserRole.ADMIN}
                simulatedRole={null}
                onSimulateRole={() => {}}
                generalSettings={comAppsAntigos}
                onSelectApp={() => {}}
                onBack={() => {}}
                canAccessSettings
                onOpenSettings={() => {}}
            />,
        );
        expect(screen.getByText('Amostras')).toBeTruthy();
        expect(screen.queryByText('Manutenção')).toBeNull();
        expect(screen.queryByText('Vazamentos')).toBeNull();
    });
});
