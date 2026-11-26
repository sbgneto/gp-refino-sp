import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import ReactGA from 'react-ga4';

export const AnalyticsTracker = () => {
  const location = useLocation();
  const measurementId = import.meta.env.VITE_GA_MEASUREMENT_ID;

  useEffect(() => {
    // Só inicializar se measurementId estiver definido e não estiver em desenvolvimento
    if (measurementId && import.meta.env.PROD) {
      try {
        ReactGA.initialize(measurementId);
        
        // Send initial pageview
        ReactGA.send({ 
          hitType: "pageview", 
          page: location.pathname + location.search 
        });
      } catch (error) {
        // Silenciar erros de analytics em desenvolvimento
        if (import.meta.env.DEV) {
          console.warn('Analytics initialization failed:', error);
        }
      }
    }
  }, [measurementId]); // Executar apenas quando measurementId é carregado

  useEffect(() => {
    // Só trackear se measurementId estiver definido e não estiver em desenvolvimento  
    if (measurementId && import.meta.env.PROD) {
      try {
        ReactGA.send({ 
          hitType: "pageview", 
          page: location.pathname + location.search 
        });
      } catch (error) {
        // Silenciar erros de analytics
        if (import.meta.env.DEV) {
          console.warn('Analytics tracking failed:', error);
        }
      }
    }
  }, [location, measurementId]);

  return null; // This component doesn't render anything
};

export default AnalyticsTracker;
