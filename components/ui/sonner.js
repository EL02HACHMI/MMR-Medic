'use client';

import { Toaster as Sonner } from 'sonner';

function Toaster(props) {
    return <Sonner theme="dark" className="toaster group" {...props} />;
}

export { Toaster };
