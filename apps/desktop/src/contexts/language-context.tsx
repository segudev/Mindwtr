import React, { createContext, useCallback, useContext, useState } from 'react';

import { type Language, translate } from '@mindwtr/core';
export type { Language };

interface LanguageContextType {
    language: Language;
    t: (key: string) => string;
    refreshRegionalFormats?: () => void;
}


const LanguageContext = createContext<LanguageContextType | undefined>(undefined);


export function LanguageProvider({ children }: { children: React.ReactNode }) {
    const [, setRegionalFormatRevision] = useState(0);
    const refreshRegionalFormats = useCallback(() => {
        setRegionalFormatRevision((revision) => revision + 1);
    }, []);

    return (
        <LanguageContext.Provider value={{ language: 'en', t: translate, refreshRegionalFormats }}>
            {children}
        </LanguageContext.Provider>
    );
}

export function useLanguage() {
    const context = useContext(LanguageContext);
    if (!context) {
        throw new Error('useLanguage must be used within a LanguageProvider');
    }
    return context;
}

