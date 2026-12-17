    runtime.register_handler("gx2", "GX2Init",
        [this](CPUContext& cpu, GuestMemory&) {
            if (state_.initialized)
                throw GuestFault("GX2 is already initialized", cpu.gpr[3], 4,
                                 cpu.pc, MemoryAccess::write);
            uint32_t allocated = 0, heap = 0;
            try {
                auto pending = parse_init(memory_, cpu.gpr[3], cpu.pc,
                                          machine_, allocated, heap);
                if (machine_) pending.main_core_id = machine_->current_core_id();
                state_ = pending;
                owned_command_buffer_ = allocated;
                owned_command_heap_ = heap;
            } catch (...) {
                if (allocated && machine_)
                    machine_->coreinit().free_expanded(heap, allocated, cpu.pc);
                throw;
            }
            return HleAction::return_to_lr;
        });
    runtime.register_handler("gx2", "GX2Shutdown",
        [this](CPUContext& cpu, GuestMemory&) {
            if (owned_command_buffer_ && machine_)
                machine_->coreinit().free_expanded(owned_command_heap_,
                                                   owned_command_buffer_, cpu.pc);
            owned_command_buffer_ = 0;
            owned_command_heap_ = 0;
            state_ = {};
            scan_scratch_.clear();
            surface_scratch_.clear();
            return HleAction::return_to_lr;
        });
