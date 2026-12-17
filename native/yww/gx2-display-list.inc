    runtime.register_handler("gx2", "GX2CopyDisplayList",
        [this](CPUContext& cpu, GuestMemory&) {
            const uint32_t address = cpu.gpr[3], bytes = cpu.gpr[4];
            memory_.validate_range(address, bytes, cpu.pc, MemoryAccess::read);
            if ((bytes % kDisplayListCommandTokenSize) != 0)
                throw GuestFault("unaligned GX2 display-list copy size",
                                 address, bytes, cpu.pc, MemoryAccess::read);
            if (bytes == 0) return HleAction::return_to_lr;
            const auto source = recorded_display_lists_.find(address);
            if (source == recorded_display_lists_.end())
                throw GuestFault("raw PM4 display-list copy is not implemented",
                                 address, bytes, cpu.pc, MemoryAccess::read);
            if (bytes > source->second.size)
                throw GuestFault("GX2 display-list copy exceeds recorded commands",
                                 address, bytes, cpu.pc, MemoryAccess::read);
            auto& destination = current_display_list();
            if (!destination.active) {
                replay_display_list(address, bytes, cpu.pc);
                return HleAction::return_to_lr;
            }
            if (destination.size > destination.capacity ||
                bytes > destination.capacity - destination.size)
                throw GuestFault("GX2 display-list copy exceeds destination capacity",
                                 destination.address, bytes, cpu.pc, MemoryAccess::write);
            const size_t count = bytes / kDisplayListCommandTokenSize;
            if (count > source->second.commands.size())
                throw GuestFault("invalid recorded GX2 display-list length",
                                 address, bytes, cpu.pc, MemoryAccess::read);
            const uint32_t core = machine_ ? machine_->current_core_id() : 0;
            // Copy commands and owned payloads now. Deferring a reference to
            // the source would be wrong if the game rebuilds that list.
            const auto& commands = source->second.commands;
            recording_display_lists_[core].insert(
                recording_display_lists_[core].end(),
                commands.begin(), commands.begin() + count);
            destination.size += bytes;
            return HleAction::return_to_lr;
        });
