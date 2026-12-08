import { useUserStore } from "~/stores/UserStore";
import { callWithNuxt } from "#app";
import { loginRedirectPath } from "~/utils/sessionExpiry";

// so annoying https://github.com/nuxt/nuxt/issues/14269
export default defineNuxtRouteMiddleware(async (to) => {
    const config = useRuntimeConfig();
    if (config.public.skipAuth) {
        return;
    }
    const nuxtApp = useNuxtApp();
    if(to.path.startsWith('/login') || to.path.startsWith('/hermes/login') || to.path.startsWith('/sgc/login') || to.path.startsWith('/peg/login') || to.path.startsWith('/peg/register') || to.path.startsWith('/calr/login') || to.path.startsWith('/hcm/login')){
        return;
    }
    
    // Skip authentication for MSKKP routes
    if (to.path.startsWith('/mskkp')) {
        return;
    }
    
    const userStore = useUserStore();
    let isLoggedIn = false;

    // Check SGC authentication for SGC routes
    if (to.path.startsWith('/sgc')) {
        // Capture before the check: a failed verify may remove the token,
        // and a token that existed but failed means the session expired.
        const hadToken = !!localStorage.getItem('sgcAuthToken');
        isLoggedIn = await userStore.isSGCUserLoggedIn();

        if (!isLoggedIn) {
            return callWithNuxt(nuxtApp, navigateTo, [loginRedirectPath('/sgc/login', to.fullPath, hadToken)]);
        }
        // User is authenticated for SGC, allow access
        return;
    }

    // Check PEG authentication for PEG routes
    if (to.path.startsWith('/peg')) {
        isLoggedIn = await userStore.isPEGUserLoggedIn();

        if (!isLoggedIn) {
            return callWithNuxt(nuxtApp, navigateTo, ['/peg/login?redirect=' + to.path]);
        }
        // User is authenticated for PEG, allow access
        return;
    }

    // Check CALR authentication for CALR routes
    if (to.path.startsWith('/calr')) {
        isLoggedIn = await userStore.isCALRUserLoggedIn();

        if (!isLoggedIn) {
            return callWithNuxt(nuxtApp, navigateTo, ['/calr/login?redirect=' + to.path]);
        }
        // User is authenticated for CALR, allow access
        return;
    }

    // Check HCM authentication for HCM routes
    if (to.path.startsWith('/hcm')) {
        // Capture before the check: a failed verify may remove the token,
        // and a token that existed but failed means the session expired.
        const hadToken = !!localStorage.getItem('hcmAuthToken');
        isLoggedIn = await userStore.isHCMUserLoggedIn();

        if (!isLoggedIn) {
            return callWithNuxt(nuxtApp, navigateTo, [loginRedirectPath('/hcm/login', to.path, hadToken)]);
        }
        // User is authenticated for HCM, allow access
        return;
    }

    // For non-SGC routes, use existing authentication
    isLoggedIn = await userStore.isUserLoggedIn();
    
    if (isLoggedIn && userStore.user && JSON.stringify(userStore.user.groups) === JSON.stringify(['hermes'])
      && !to.path.startsWith('/hermes')) {
        // eslint-disable-next-line no-undef
        throw createError({
            statusCode: 403,
            message: 'Forbidden',
        });
    }

    if (userStore.user) {
        return;
    }

    if (!isLoggedIn) {
        if (to.path.startsWith('/hermes')) {
            return callWithNuxt(nuxtApp, navigateTo, ['/hermes/login?redirect=' + to.path]);
        } else {
            return callWithNuxt(nuxtApp, navigateTo, ['/login?redirect=' + to.path]);
        }
    }
});
