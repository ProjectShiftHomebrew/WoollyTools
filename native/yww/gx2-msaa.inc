// Included inside nwii::runtime, after the AddrLib-compatible helpers.
// The R7XX alignment rules are ComputeSurfaceAlignmentsMacrotiled and
// ComputeSurfaceInfoMacroTiled from decaf-emu/addrlib/src/r600/r600addrlib.cpp.
// MSAA remains MSAA: include every sample in the allocation. Never "fix"
// initialization by changing the guest's AA field to single-sample.
namespace {
LatteSurfaceComputeResult calculate_browser_msaa_surface(
    const LatteSurfaceDescriptor& s) {
    if (s.aa > 3)
        return surface_error(LatteSurfaceComputeErrorCode::unsupported_aa, s);
    // GX2 2D, 2D array, 2D MSAA, and 2D MSAA array.
    if (s.dim != 1 && s.dim != 5 && s.dim != 6 && s.dim != 7)
        return surface_error(LatteSurfaceComputeErrorCode::unsupported_dim, s);
    if (s.mip_levels > 1)
        return surface_error(LatteSurfaceComputeErrorCode::unsupported_mip_levels, s);
    if (s.tile_mode != kTileDefault && s.tile_mode != kTile1DThin1 &&
        s.tile_mode != kTile2DThin1)
        return surface_error(LatteSurfaceComputeErrorCode::unsupported_tile_mode, s);
    const auto bits = surface_element_bits(s.format);
    if (!bits || is_block_compressed(s.format))
        return surface_error(LatteSurfaceComputeErrorCode::unsupported_format, s);
    // Leave room for alignment without wrapping the guest's 32-bit dimensions.
    if (s.width > UINT32_MAX - 0x4000u || s.height > UINT32_MAX - 0x4000u)
        return surface_error(LatteSurfaceComputeErrorCode::overflow, s);
    const uint32_t samples = 1u << s.aa;
    const uint32_t slices = (s.dim == 5 || s.dim == 7)
        ? std::max(1u, s.depth) : 1u;
    // Latte's no1DTiledMSAA flag promotes a requested microtiled MSAA
    // surface to 2D thin, including small dimensions.
    const auto info = compute_addr_surface_info(
        kTile2DThin1, *bits, std::max(1u, s.width),
        std::max(1u, s.height), slices, samples);
    const auto bytes = checked_surface_byte_count(
        info.pitch, info.height, slices, *bits / 8u, samples);
    if (std::holds_alternative<LatteSurfaceErrorCode>(bytes))
        return surface_error(LatteSurfaceComputeErrorCode::overflow, s);
    return LatteSurfaceLayout{
        kTile2DThin1, (s.swizzle & 0xFF00FFFFu) | 0xD0000u,
        std::get<uint32_t>(bytes), 0u, info.base_align, info.pitch, 1u, {}};
}
}
