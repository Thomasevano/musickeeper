import type { ApplicationService } from '@adonisjs/core/types'
import { LinkParserPort } from '#application/ports/link_parser.port.js'
import { PlatformMetadataPort } from '#application/ports/platform_metadata.port.js'
import { CachedSearchAdapter } from '#infrastructure/adapters/cached_search.adapter.js'
import { MusicBrainzSearchAdapter } from '#infrastructure/adapters/musicbrainz/musicbrainz_search.adapter.js'
import { LinkParserAdapter } from '#infrastructure/adapters/link_parser.adapter.js'
import { PlatformMetadataAdapter } from '#infrastructure/adapters/platform_metadata.adapter.js'
import { ExtractLinkMetadataUseCase } from '#application/use-cases/extract_link_metadata.use_case.js'
import { FetchPlatformMetadataUseCase } from '#application/use-cases/fetch_platform_metadata.use_case.js'

export default class LinkProvider {
  constructor(protected app: ApplicationService) {}

  async boot() {
    this.app.container.singleton(LinkParserPort, () => {
      return this.app.container.make(LinkParserAdapter)
    })

    this.app.container.singleton(PlatformMetadataPort, () => {
      return this.app.container.make(PlatformMetadataAdapter)
    })

    this.app.container.singleton(ExtractLinkMetadataUseCase, async () => {
      const parser = await this.app.container.make(LinkParserPort)
      const metadata = await this.app.container.make(PlatformMetadataPort)
      // Old tabs automatically save the first result; never share interactive rankings or cache entries.
      const search = new CachedSearchAdapter(new MusicBrainzSearchAdapter('automatic'))
      return new ExtractLinkMetadataUseCase(parser, metadata, search)
    })

    this.app.container.singleton(FetchPlatformMetadataUseCase, async () => {
      const parser = await this.app.container.make(LinkParserPort)
      const metadata = await this.app.container.make(PlatformMetadataPort)
      return new FetchPlatformMetadataUseCase(parser, metadata)
    })
  }
}
