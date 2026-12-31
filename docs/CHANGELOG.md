# [1.11.0](https://github.com/easingthemes/aem-mcp-server/compare/v1.10.1...v1.11.0) (2026-12-31)


### Features

* **cli:** read AEM instances and auth mode from the environment ([1047d0c](https://github.com/easingthemes/aem-mcp-server/commit/1047d0c55635d57b91b354210565644ffcd71ae9))

## [1.10.1](https://github.com/easingthemes/aem-mcp-server/compare/v1.10.0...v1.10.1) (2026-12-31)


### Bug Fixes

* **content-fragments:** use the real AEMaaCS Content Fragment API ([d9b3df1](https://github.com/easingthemes/aem-mcp-server/commit/d9b3df1f99baffd38be0a29a48cd74e469291e73))

# [1.10.0](https://github.com/easingthemes/aem-mcp-server/compare/v1.9.0...v1.10.0) (2026-12-30)


### Bug Fixes

* **security:** strip HTML tags completely when reading AEM messages ([a04e095](https://github.com/easingthemes/aem-mcp-server/commit/a04e095933fc85aaec022cbe154441be266b81f6))


### Features

* **content:** fix replication, search and node reads; add version, export and property tools ([2e3870b](https://github.com/easingthemes/aem-mcp-server/commit/2e3870b190c4457467f6d24cfe2b298a7bed7b54))

# [1.9.0](https://github.com/easingthemes/aem-mcp-server/compare/v1.8.0...v1.9.0) (2026-12-30)


### Bug Fixes

* **cli:** print the package version with --version ([c67d857](https://github.com/easingthemes/aem-mcp-server/commit/c67d857c808adea16dabfddf2eb91df4721fecf0))
* **deps:** update hono, cross-spawn and the MCP SDK in the lockfile ([fc13f6a](https://github.com/easingthemes/aem-mcp-server/commit/fc13f6ac360f1885b834e9a826b6677548a5d8bf))
* **errors:** show AEM's error message and retry only transient errors ([19db343](https://github.com/easingthemes/aem-mcp-server/commit/19db343b9bd60743841e7ca9c0c6375331f107e3))
* **mcp:** report the package version to clients ([e3d60f2](https://github.com/easingthemes/aem-mcp-server/commit/e3d60f2285361df8d4933f8ee9d90280a156875d))


### Features

* **assets:** add createAssetFolder tool ([3bc0a98](https://github.com/easingthemes/aem-mcp-server/commit/3bc0a983227050cef12f052e41cc966d9368ec67))
* **assets:** add listAssets, delete via Sling POST, refuse binary upload ([00cb7cb](https://github.com/easingthemes/aem-mcp-server/commit/00cb7cbc9f92c8b596b52b81fb8a214373cc3061))
* **auth:** choose auth per --instances entry ([2c0fcd7](https://github.com/easingthemes/aem-mcp-server/commit/2c0fcd70f0a9fa1b205b3f11acb6e114c8d40506))

# [1.8.0](https://github.com/easingthemes/aem-mcp-server/compare/v1.7.3...v1.8.0) (2026-12-30)


### Features

* **auth:** add per-user SSO login via browser (--auth browser) ([a831d4e](https://github.com/easingthemes/aem-mcp-server/commit/a831d4e92c6362902af0376ec6613cff2c241d49))

## [1.7.3](https://github.com/easingthemes/aem-mcp-server/compare/v1.7.2...v1.7.3) (2026-11-24)


### Bug Fixes

* **server:** require auth or local-only access for the HTTP MCP endpoint ([d7b8528](https://github.com/easingthemes/aem-mcp-server/commit/d7b852843a20d3a733f84479e844c28667120e15))

## [1.7.2](https://github.com/easingthemes/aem-mcp-server/compare/v1.7.1...v1.7.2) (2026-11-24)


### Bug Fixes

* **cf:** add missing JCR nodes when creating content fragments on AEM 6.5 ([fa2e227](https://github.com/easingthemes/aem-mcp-server/commit/fa2e227d1e28477d4736542048876b32f854ae01))
* **deps:** update transitive dependencies to patch audit vulnerabilities ([81975ec](https://github.com/easingthemes/aem-mcp-server/commit/81975ec18c4db0dd807ac7f49ed191916ea5ccdb))

## [1.7.1](https://github.com/easingthemes/aem-mcp-server/compare/v1.7.0...v1.7.1) (2026-06-11)


### Bug Fixes

* Trigger Manual Release ([9111f25](https://github.com/easingthemes/aem-mcp-server/commit/9111f2578cbbca4e07ad5d9b17b8a643cce71843))

# [1.7.0](https://github.com/easingthemes/aem-mcp-server/compare/v1.6.2...v1.7.0) (2026-06-11)


### Bug Fixes

* Trigger Manual Release ([acf98a1](https://github.com/easingthemes/aem-mcp-server/commit/acf98a1761f69b06c50b9f0618f621e3377831cb))


### Features

* **content-fragments:** add mergeJsonField action for JSON-string fields ([dac7c14](https://github.com/easingthemes/aem-mcp-server/commit/dac7c14d4aa110ca28ea882a49f38ae38607a4dd))

## [1.6.2](https://github.com/easingthemes/aem-mcp-server/compare/v1.6.1...v1.6.2) (2026-03-23)


### Bug Fixes

* use :content form field for Sling import to preserve sling:resourceType ([c3e4610](https://github.com/easingthemes/aem-mcp-server/commit/c3e46104d4438e9b99fe6c5e0e5a72a9e3ed0604))

## [1.6.1](https://github.com/easingthemes/aem-mcp-server/compare/v1.6.0...v1.6.1) (2026-03-23)


### Bug Fixes

* **instances:** include port in host when parsing URL-style instance strings ([ccaf9ae](https://github.com/easingthemes/aem-mcp-server/commit/ccaf9ae1090a010972e2e2ca01b0db910500557f))

# [1.6.0](https://github.com/easingthemes/aem-mcp-server/compare/v1.5.1...v1.6.0) (2026-03-20)


### Features

* add CCA-F improvements for tool discoverability and response quality ([537dbc1](https://github.com/easingthemes/aem-mcp-server/commit/537dbc113363ce51e0163ceda6bb924a030a65af))
* **mcp:** add MCP resource support for upfront catalog discovery ([af363b3](https://github.com/easingthemes/aem-mcp-server/commit/af363b355ab930aa559349129bdec8b107576712))

## [1.5.1](https://github.com/easingthemes/aem-mcp-server/compare/v1.5.0...v1.5.1) (2026-03-20)


### Bug Fixes

* use Sling import operation for template child node expansion ([8a5dc12](https://github.com/easingthemes/aem-mcp-server/commit/8a5dc127d08e0a834543021afa3f58f0e348deb3))

# [1.5.0](https://github.com/easingthemes/aem-mcp-server/compare/v1.4.0...v1.5.0) (2026-03-15)


### Features

* add ContentFragmentManager with AEMaaCS/6.5 routing ([97aae3e](https://github.com/easingthemes/aem-mcp-server/commit/97aae3e69628b6e41919fd3030e7bc7bbbdeb485))
* add PUT method to AEMFetch for CF Management API ([403e750](https://github.com/easingthemes/aem-mcp-server/commit/403e75017074661a68bf85800f56fb3d3ed7dbef))
* **cf:** add content fragment tool schemas and wire into connector/handler ([afd4161](https://github.com/easingthemes/aem-mcp-server/commit/afd4161f3e41ef37ba19b3ddebadbf884560f698))
* **xf:** add experience fragment tools with CRUD and variation support ([07acd9f](https://github.com/easingthemes/aem-mcp-server/commit/07acd9f9acc93800a1ab7e0889e6fb7bc04b4038))

# [1.4.0](https://github.com/easingthemes/aem-mcp-server/compare/v1.3.9...v1.4.0) (2026-03-15)


### Bug Fixes

* add transport onclose cleanup and improve logging ([8a141b9](https://github.com/easingthemes/aem-mcp-server/commit/8a141b9e977f3625552b0c4bf224ac03edafce21))
* address critical security and error handling issues ([5dac254](https://github.com/easingthemes/aem-mcp-server/commit/5dac2545e255d01d1b315b27491af128fc24f35d))
* restore MCP Registry token entries in .gitignore ([276af78](https://github.com/easingthemes/aem-mcp-server/commit/276af7897c826b57e231086f49e59121611af7b8))
* restore package identity after Netcentric sync ([328b7f2](https://github.com/easingthemes/aem-mcp-server/commit/328b7f2d6fa071db0f5b833149caeed4511212fb))


### Features

* add stdio transport and multi-instance support ([3d75b0c](https://github.com/easingthemes/aem-mcp-server/commit/3d75b0cf31579ed1a4947672269c2130462518af))
* add stdio transport and multi-instance support ([af4ec5d](https://github.com/easingthemes/aem-mcp-server/commit/af4ec5d64d87156b6e6583945121b3ab847a2401))
* add zod and zod-to-json-schema dependencies ([04f7012](https://github.com/easingthemes/aem-mcp-server/commit/04f70122b87c8babe3e9c9f10b90e61bdb548c74))
* migrate tool schemas to Zod with input validation ([60eb261](https://github.com/easingthemes/aem-mcp-server/commit/60eb261c71ddd8a673a3f262809fe600b376ce46))
