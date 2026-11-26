import { logger } from './logger';

/**
 * Utilitários para integração com Hardware NFC via Web NFC API.
 * Fornece métodos para leitura de TAGs físicas vinculadas aos ativos.
 */

/**
 * Verifica se o dispositivo e o navegador suportam a API Web NFC (NDEFReader).
 * Requer HTTPS e suporte nativo (disponível no Chrome para Android).
 */
export const isNfcSupported = (): boolean => {
  return typeof window !== 'undefined' && 'NDEFReader' in (window as any);
};

/**
 * Inicia o processo de escaneamento de uma TAG NFC.
 * @returns {Promise<string>} O Serial Number da TAG lida em formato hexadecimal ou o conteúdo de texto.
 * @throws {Error} Caso o NFC não seja suportado, permissão negada ou erro de leitura.
 */
export const scanNfcTag = async (): Promise<string> => {
  if (!isNfcSupported()) {
    const errorMsg = 'Web NFC não é suportado neste dispositivo ou navegador. Certifique-se de estar usando Chrome no Android via HTTPS.';
    logger.error(errorMsg, { operation: 'nfc_scan_init' });
    throw new Error(errorMsg);
  }

  try {
    const ndef = new (window as any).NDEFReader();
    
    // Ativa o hardware NFC e solicita permissão ao usuário
    await ndef.scan();
    
    logger.info('Hardware NFC ativado, aguardando aproximação da TAG...', { 
      operation: 'nfc_scan_start' 
    });

    return new Promise((resolve, reject) => {
      // Timeout de 20 segundos para evitar que o hardware fique em loop infinito
      const timeout = setTimeout(() => {
        reject(new Error('Tempo limite de leitura (20s) atingido. Tente novamente.'));
      }, 20000);

      // Evento disparado em caso de erro físico de leitura
      ndef.onreadingerror = () => {
        clearTimeout(timeout);
        logger.error('NFC: Erro de hardware ao tentar ler a TAG.', { 
          operation: 'nfc_scan_reading_error' 
        });
        reject(new Error('Falha na comunicação com a TAG. Posicione-a corretamente.'));
      };

      // Evento disparado quando uma TAG é detectada e lida com sucesso
      ndef.onreading = (event: any) => {
        clearTimeout(timeout);
        const { serialNumber } = event;
        
        if (serialNumber) {
          const formattedSerial = serialNumber.replace(/[:\s-]/g, '').toUpperCase();
          logger.info('NFC: TAG lida com sucesso (Serial).', { 
            operation: 'nfc_scan_success', 
            serial: formattedSerial 
          });
          resolve(formattedSerial);
        } else {
          // Fallback: Tenta ler conteúdo NDEF se serialNumber não estiver disponível
          if (event.message && event.message.records && event.message.records.length > 0) {
            const record = event.message.records[0];
            if (record.recordType === 'text') {
              const decoder = new TextDecoder(record.encoding || 'utf-8');
              const text = decoder.decode(record.data);
              const formattedText = text.trim().toUpperCase();
              logger.info('NFC: TAG lida com sucesso (Mensagem).', { 
                operation: 'nfc_scan_success', 
                content: formattedText 
              });
              resolve(formattedText);
              return;
            }
          }
          reject(new Error('TAG detectada, mas não foi possível ler um identificador válido.'));
        }
      };
    });
  } catch (error: any) {
    if (error.name === 'NotAllowedError') {
      throw new Error('Permissão para usar o hardware NFC foi negada pelo usuário.');
    }
    
    logger.error('NFC: Falha crítica ao iniciar serviço de leitura.', { 
      operation: 'nfc_scan_critical',
      error: error.message 
    });
    throw error;
  }
};
