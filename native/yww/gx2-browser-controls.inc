    runtime.register_handler("gx2", "GX2SetDebugMode",
        [this](CPUContext& cpu, GuestMemory&) {
            state_.debug_mode = cpu.gpr[3];
            return HleAction::return_to_lr;
        });
    runtime.register_handler("gx2", "GX2SetDepthOnlyControl",
        [this](CPUContext& cpu, GuestMemory&) {
            if (cpu.gpr[5] > 7)
                throw GuestFault("invalid GX2 depth compare function",
                                 cpu.gpr[5], 4, cpu.pc, MemoryAccess::read);
            auto& depth = state_.depth_stencil;
            depth.valid = true;
            depth.args[0] = cpu.gpr[3] != 0;
            depth.args[1] = cpu.gpr[4] != 0;
            depth.args[2] = cpu.gpr[5];
            return HleAction::return_to_lr;
        });
    runtime.register_handler("gx2", "GX2SetCullOnlyControl",
        [this](CPUContext& cpu, GuestMemory&) {
            if (cpu.gpr[3] > 1)
                throw GuestFault("invalid GX2 front-face orientation",
                                 cpu.gpr[3], 4, cpu.pc, MemoryAccess::read);
            auto& polygon = state_.polygon_control;
            polygon.valid = true;
            polygon.args[0] = cpu.gpr[3];
            polygon.args[1] = cpu.gpr[4] != 0;
            polygon.args[2] = cpu.gpr[5] != 0;
            return HleAction::return_to_lr;
        });
