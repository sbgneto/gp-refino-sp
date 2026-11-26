import { supabase } from '../supabase';

/**
 * Testa a conectividade com o Supabase
 */
export async function testSupabaseConnection(): Promise<{
  auth: boolean;
  database: boolean;
  realtime: boolean;
  errors: string[];
}> {
  const results = {
    auth: false,
    database: false,
    realtime: false,
    errors: [] as string[]
  };

  try {
    // Teste de autenticação
    const { data: authData, error: authError } = await supabase.auth.getUser();
    results.auth = !authError;
    if (authError) {
      results.errors.push(`Auth Error: ${authError.message}`);
    }

    // Teste de banco de dados - query simples
    const { data: dbData, error: dbError } = await supabase
      .from('sectors')
      .select('id')
      .limit(1);
    
    results.database = !dbError;
    if (dbError) {
      results.errors.push(`Database Error: ${dbError.message}`);
    }

    // Teste de realtime - criar channel de teste
    const testChannel = supabase.channel('connection-test');
    
    const realtimePromise = new Promise<boolean>((resolve) => {
      const timeout = setTimeout(() => {
        results.errors.push('Realtime timeout - possível problema de WebSocket/CSP');
        resolve(false);
      }, 5000);

      testChannel.subscribe((status) => {
        clearTimeout(timeout);
        if (status === 'SUBSCRIBED') {
          resolve(true);
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          results.errors.push(`Realtime Error: ${status}`);
          resolve(false);
        }
      });
    });

    results.realtime = await realtimePromise;
    
    // Limpar channel de teste
    supabase.removeChannel(testChannel);

  } catch (error) {
    results.errors.push(`Connection Error: ${error instanceof Error ? error.message : String(error)}`);
  }

  return results;
}

/**
 * Executa diagnóstico completo e exibe no console
 */
export async function runConnectionDiagnostic() {
  console.log('🔍 Iniciando diagnóstico de conexão Supabase...');
  
  const results = await testSupabaseConnection();
  
  console.log('📊 Resultados do diagnóstico:');
  console.log(`✅ Auth: ${results.auth ? 'OK' : 'ERRO'}`);
  console.log(`✅ Database: ${results.database ? 'OK' : 'ERRO'}`);
  console.log(`✅ Realtime: ${results.realtime ? 'OK' : 'ERRO'}`);
  
  if (results.errors.length > 0) {
    console.log('❌ Erros encontrados:');
    results.errors.forEach(error => console.log(`  - ${error}`));
    
    // Sugestões baseadas nos erros
    if (results.errors.some(e => e.includes('CSP') || e.includes('WebSocket'))) {
      console.log('\n💡 Sugestões:');
      console.log('  - Verificar configuração CSP para wss:// (WebSocket)');
      console.log('  - Verificar se connect-src permite *.supabase.co');
      console.log('  - Verificar firewall/proxy bloqueando WebSocket');
    }
  } else {
    console.log('✅ Todas as conexões estão funcionando!');
  }
  
  return results;
}