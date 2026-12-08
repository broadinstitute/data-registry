// https://nuxt.com/docs/api/configuration/nuxt-config
export default defineNuxtConfig({
  ssr: false,

  devtools: {
      enabled: true,

      timeline: {
          enabled: true,
      },
  },
  build: {
    sourcemap: true,  // Ensure this is enabled
  },

  app: {
      head: {
          title: "KPN Data Registry",
      },
      buildAssetsDir: `/_nuxt/${Date.now()}/`
  },

  css: [
      //"bootstrap/dist/css/bootstrap.css",
      "bootstrap-icons/font/bootstrap-icons.css",
      //"assets/css/styles.css",
      "primeicons/primeicons.css",
      "primeflex/primeflex.scss",
      "primevue/resources/primevue.min.css",
      "@/assets/styles.scss",
      // "assets/css/base.css",
      "primevue/resources/themes/aura-light-indigo/theme.css", // Default theme for hermes/datasets
  ],

  runtimeConfig: {
      public: {
          skipAuth: false,
          apiBaseUrl: "",
          phenotypesUrl: "",
          googleAuthClientId: "",
          googleAuthRedirectUri: "",
          // User service configuration for SGC/PEG/CALR
          userServiceUrl: "https://users.kpndataregistry.org",
          sgcUserGroup: "sgc",
          pegUserGroup: "peg",
          calrUserGroup: "calr",
          hcmUserGroup: "hcm",
          // SGC forest plot page (/sgc/forest): the most /api/sgc/forest requests it keeps in
          // flight at once, for MA summaries and for cohort loads. Read at `nuxt generate`
          // time from NUXT_PUBLIC_SGC_FOREST_SUMMARY_CONCURRENCY / _COHORT_CONCURRENCY.
          sgcForestSummaryConcurrency: 4,
          sgcForestCohortConcurrency: 2
      },
  },

  modules: [
      "@pinia/nuxt",
      "@nuxt/devtools", // "@nuxtjs/tailwindcss",
      "nuxt-primevue",
      "nuxt-shiki",
  ],

  primevue: {
      options: { unstyled: false, ripple: true },
      //importPT: {
      //    from: "/presets/lara/",
      //}, //import and apply preset
      components: {
          // prefix: "Prime",
      },
  },

  shiki: {
      bundledLangs: [
          "javascript",
          "typescript",
          "json",
          "html",
          "css",
          "scss",
          "yaml",
          "markdown",
          "r",
      ],
  },


  telemetry: false,

  hooks: {
      'pages:extend'(pages) {
          // add a route
          pages.push({
              path: '/',
              redirect: '/datasets'
          });
      }
  },
    vite: {
        server: {
            allowedHosts: ['local.kpndataregistry.org']
        }
    },

  compatibilityDate: "2024-07-15"
});
